import { roleMention, userMention, type BaseMessageOptions, type Client, type SendableChannels } from "discord.js";
import { logErrorToDiscord } from "../utils/errorLogger";
import { assertLiveDataIsFresh, fetchItemCatalog, fetchLiveSnapshot, fetchPreviousStockTimeMs, fetchWeatherDetails } from "./client";
import { buildRareItemEmbed, buildShopOpeningEmbed, buildWeatherEmbed } from "./embeds";
import { startReminderControls } from "./reminderControls";
import { createReminderList, type ReminderList } from "./reminderList";
import { ITEM_LIST, ROLE_PING_LIST, WEATHER_LIST } from "./reminderMessages";
import { findOpenShopNames, findRareItems, getNextCheckDelayMs, hasRotated } from "./rotation";
import type { LiveSnapshot, ItemCatalog, OpenShop, RareItem, Shop, WeatherDetails } from "./types";

const CALM_WEATHER = "Clear Skies";
const SHOP_NAME_BY_WEATHER: Readonly<Record<string, string>> = {
  Dawn: "dawn",
  "Amber Moon": "amber",
  Rain: "rain",
  Snow: "snow",
  Thunderstorm: "thunder",
};
const WEATHER_SHOP_NAMES = Object.values(SHOP_NAME_BY_WEATHER);
const MAX_PAIR_WAIT_MS = 45_000;
const MAX_EMBEDS_PER_MESSAGE = 10;
const MAX_PINGS_PER_MESSAGE = 80;
const UNKNOWN_WEATHER_DETAILS: WeatherDetails = { mutation: null, endsAtMs: null, spriteUrl: null };

export interface MagicGardenWatcherOptions {
  alertChannelId: string;
  intervalMs: number;
  rareItemRoleId: string;
  rareRarities: readonly string[];
  rareEggNames: readonly string[];
  reminderChannelId: string;
  defaultReminderItems: readonly string[];
  defaultRolePingItems: readonly string[];
  weatherNames: readonly string[];
}

interface WatcherState {
  itemCatalog: ItemCatalog | null;
  announcedWeather: string | null;
  alertedRestocks: Map<string, number | null> | null;
  announcedOpenShops: Set<string> | null;
  waitingSinceMs: Map<string, number>;
  reportedErrors: Map<string, string>;
}

interface WatcherContext {
  client: Client;
  options: MagicGardenWatcherOptions;
  reminderList: ReminderList;
  weatherReminderList: ReminderList;
  rolePingList: ReminderList;
  state: WatcherState;
}

async function runStep(state: WatcherState, step: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
    state.reportedErrors.delete(step);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (state.reportedErrors.get(step) === message) return;
    state.reportedErrors.set(step, message);
    await logErrorToDiscord(`magic garden ${step}`, error);
  }
}

async function fetchSendableChannel(client: Client, channelId: string): Promise<SendableChannels> {
  const channel = await client.channels.fetch(channelId).catch((error: unknown) => {
    throw new Error(`Cannot reach channel ${channelId}`, { cause: error });
  });
  if (!channel?.isSendable()) throw new Error(`Cannot send to channel ${channelId}`);
  return channel;
}

async function loadItemCatalog(state: WatcherState, shop: Shop): Promise<ItemCatalog> {
  const { itemCatalog } = state;
  const isStale = shop.items.some(({ name }) => !itemCatalog?.has(name));
  if (itemCatalog && !isStale) return itemCatalog;
  await runStep(state, "item catalog", async () => {
    state.itemCatalog = await fetchItemCatalog();
  });
  if (!state.itemCatalog) throw new Error("No item catalog loaded yet");
  return state.itemCatalog;
}

async function loadWeatherDetails(state: WatcherState, weather: string): Promise<WeatherDetails> {
  let details = UNKNOWN_WEATHER_DETAILS;
  await runStep(state, "weather details", async () => {
    details = await fetchWeatherDetails(weather);
  });
  return details;
}

async function loadPreviousStockTimes(state: WatcherState, shopName: string, alertItems: readonly RareItem[]): Promise<Map<string, number | null>> {
  const previousStockTimes = new Map<string, number | null>();
  await runStep(state, "stock history", async () => {
    await Promise.all(
      alertItems.map(async ({ shopItem }) => {
        previousStockTimes.set(shopItem.name, await fetchPreviousStockTimeMs(shopName, shopItem.name));
      }),
    );
  });
  return previousStockTimes;
}

function findSubscriberIds(reminderList: ReminderList, names: readonly string[]): string[] {
  const subscribers = reminderList.getSubscribers();
  return names.flatMap((name) => subscribers?.get(name) ?? []);
}

function getRolePingItemNames({ options, rolePingList }: WatcherContext): readonly string[] {
  const listedItems = rolePingList.getSubscribers();
  return listedItems ? [...listedItems.keys()] : options.defaultRolePingItems;
}

function findRoleIds(context: WatcherContext, itemNames: readonly string[]): string[] {
  const rolePingItemNames = getRolePingItemNames(context);
  return itemNames.some((itemName) => rolePingItemNames.includes(itemName)) ? [context.options.rareItemRoleId] : [];
}

function buildPing(userIds: readonly string[], roleIds: readonly string[]): Pick<BaseMessageOptions, "content" | "allowedMentions"> {
  const pingedUserIds = [...new Set(userIds)].slice(0, MAX_PINGS_PER_MESSAGE);
  const mentions = [...roleIds.map((roleId) => roleMention(roleId)), ...pingedUserIds.map((userId) => userMention(userId))];
  return { content: mentions.join(" "), allowedMentions: { users: pingedUserIds, roles: roleIds } };
}

async function sendRareItemAlert(context: WatcherContext, shopName: string, shop: Shop): Promise<void> {
  const { client, options, reminderList, state } = context;
  const itemCatalog = await loadItemCatalog(state, shop);
  const subscribers = reminderList.getSubscribers() ?? new Map<string, readonly string[]>();
  const requestedItemNames = [...subscribers].filter(([, userIds]) => userIds.length).map(([itemName]) => itemName);
  const alertItems = findRareItems(shop, itemCatalog, options.rareRarities, [...options.rareEggNames, ...requestedItemNames, ...getRolePingItemNames(context)]);
  if (alertItems.length === 0) return;

  const previousStockTimes = await loadPreviousStockTimes(state, shopName, alertItems);
  const channel = await fetchSendableChannel(client, options.alertChannelId);
  for (let start = 0; start < alertItems.length; start += MAX_EMBEDS_PER_MESSAGE) {
    const messageItems = alertItems.slice(start, start + MAX_EMBEDS_PER_MESSAGE);
    const embeds = messageItems.map((alertItem) => buildRareItemEmbed(alertItem, shop.nextRestockAtMs, previousStockTimes.get(alertItem.shopItem.name) ?? null));
    const itemNames = messageItems.map(({ shopItem }) => shopItem.displayName);
    const ping = buildPing(findSubscriberIds(reminderList, itemNames), findRoleIds(context, itemNames));
    await channel.send({ ...ping, embeds });
  }
}

function recordBaselineRestocks(shops: LiveSnapshot["shops"]): Map<string, number | null> {
  return new Map(Object.entries(shops).map(([shopName, shop]) => [shopName, shop.isOpen ? shop.nextRestockAtMs : null]));
}

async function alertRareItems(context: WatcherContext, shops: LiveSnapshot["shops"]): Promise<void> {
  const { alertedRestocks } = context.state;
  if (!alertedRestocks) {
    context.state.alertedRestocks = recordBaselineRestocks(shops);
    return;
  }

  for (const [shopName, shop] of Object.entries(shops)) {
    if (WEATHER_SHOP_NAMES.includes(shopName)) continue;
    if (!shop.isOpen) {
      alertedRestocks.set(shopName, null);
    } else if (hasRotated(alertedRestocks.get(shopName), shop)) {
      await sendRareItemAlert(context, shopName, shop);
      alertedRestocks.set(shopName, shop.nextRestockAtMs);
    }
  }
}

async function sendWeatherShopMessage(context: WatcherContext, weather: string | null, shopName: string | null, shop: Shop | null): Promise<void> {
  const { client, options, reminderList, weatherReminderList, state } = context;
  const openShop: OpenShop | null = shopName !== null && shop ? { name: shopName, shop, itemCatalog: await loadItemCatalog(state, shop) } : null;
  const stockedItemNames = openShop?.shop.items.filter(({ stock }) => stock > 0).map(({ displayName }) => displayName) ?? [];
  const userIds = [
    ...findSubscriberIds(weatherReminderList, weather === null ? [] : [weather]),
    ...findSubscriberIds(reminderList, stockedItemNames),
  ];

  const channel = await fetchSendableChannel(client, options.alertChannelId);
  const weatherEmbeds = weather === null ? [] : [buildWeatherEmbed(weather, await loadWeatherDetails(state, weather), openShop)];
  const embeds = weather === null && openShop ? [buildShopOpeningEmbed(openShop)] : weatherEmbeds;
  await channel.send({ ...buildPing(userIds, findRoleIds(context, stockedItemNames)), embeds });
}

function shouldKeepWaiting({ waitingSinceMs }: WatcherState, pendingName: string): boolean {
  const startedWaitingAtMs = waitingSinceMs.get(pendingName) ?? Date.now();
  waitingSinceMs.set(pendingName, startedWaitingAtMs);
  return Date.now() - startedWaitingAtMs < MAX_PAIR_WAIT_MS;
}

async function alertWeatherAndShop(context: WatcherContext, { weather, shops }: LiveSnapshot): Promise<void> {
  if (weather === null) return;
  const { state } = context;
  const openShopNames = findOpenShopNames(shops, WEATHER_SHOP_NAMES);
  if (!state.announcedOpenShops) {
    state.announcedWeather = weather;
    state.announcedOpenShops = new Set(openShopNames);
    return;
  }

  const announcedOpenShops = new Set([...state.announcedOpenShops].filter((shopName) => openShopNames.includes(shopName)));
  state.announcedOpenShops = announcedOpenShops;
  if (weather === CALM_WEATHER) state.announcedWeather = weather;
  const newShopNames = openShopNames.filter((shopName) => !announcedOpenShops.has(shopName));
  const isNewWeather = weather !== state.announcedWeather;
  if (!isNewWeather && !newShopNames.length) state.waitingSinceMs.clear();
  const weatherShopName = SHOP_NAME_BY_WEATHER[weather] ?? null;

  if (isNewWeather) {
    const isShopMissing = weatherShopName !== null && !openShopNames.includes(weatherShopName);
    if (isShopMissing && shouldKeepWaiting(state, weather)) return;
    const newShop = weatherShopName !== null && newShopNames.includes(weatherShopName) ? (shops[weatherShopName] ?? null) : null;
    await sendWeatherShopMessage(context, weather, weatherShopName, newShop);
    state.announcedWeather = weather;
    if (weatherShopName !== null && newShop) announcedOpenShops.add(weatherShopName);
  }

  for (const shopName of newShopNames) {
    if (announcedOpenShops.has(shopName)) continue;
    if (shopName !== weatherShopName && shouldKeepWaiting(state, shopName)) continue;
    await sendWeatherShopMessage(context, null, shopName, shops[shopName] ?? null);
    announcedOpenShops.add(shopName);
  }
}

async function runAlertSteps(context: WatcherContext, snapshot: LiveSnapshot): Promise<void> {
  const { state } = context;
  await runStep(state, "rare item alert", () => alertRareItems(context, snapshot.shops));
  await runStep(state, "weather alert", () => alertWeatherAndShop(context, snapshot));
  await runStep(state, "data freshness", assertLiveDataIsFresh);
}

export function startMagicGardenWatcher(client: Client, options: MagicGardenWatcherOptions): void {
  if (!options.alertChannelId) {
    console.warn("[magic garden] No channel ID configured, watcher will not start.");
    return;
  }

  const state: WatcherState = {
    itemCatalog: null,
    announcedWeather: null,
    alertedRestocks: null,
    announcedOpenShops: null,
    waitingSinceMs: new Map(),
    reportedErrors: new Map(),
  };
  const reminderList = createReminderList(client, options.reminderChannelId, ITEM_LIST, options.defaultReminderItems);
  const weatherReminderList = createReminderList(client, options.reminderChannelId, WEATHER_LIST, options.weatherNames);
  const rolePingList = createReminderList(client, options.reminderChannelId, ROLE_PING_LIST, options.defaultRolePingItems);
  startReminderControls(client, reminderList);
  startReminderControls(client, weatherReminderList);
  startReminderControls(client, rolePingList);
  const context: WatcherContext = { client, options, reminderList, weatherReminderList, rolePingList, state };

  let isRefreshingStockTimes = false;

  async function refreshListStockTimes(): Promise<void> {
    if (isRefreshingStockTimes) return;
    isRefreshingStockTimes = true;
    try {
      await runStep(state, "reminder list stock times", () => reminderList.refreshStockTimes());
      await runStep(state, "role ping list stock times", () => rolePingList.refreshStockTimes());
    } finally {
      isRefreshingStockTimes = false;
    }
  }

  async function poll(): Promise<void> {
    try {
      await runStep(state, "reminder list", () => reminderList.load());
      await runStep(state, "weather reminder list", () => weatherReminderList.load());
      await runStep(state, "role ping list", () => rolePingList.load());
      await runStep(state, "snapshot", async () => runAlertSteps(context, await fetchLiveSnapshot()));
      void refreshListStockTimes();
    } finally {
      setTimeout(() => void poll(), getNextCheckDelayMs(Date.now(), options.intervalMs));
    }
  }

  void poll();
}
