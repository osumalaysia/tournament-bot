import { roleMention, userMention, type BaseMessageOptions, type Client, type SendableChannels } from "discord.js";
import { logErrorToDiscord } from "../utils/errorLogger";
import { fetchLiveSnapshot, fetchItemCatalog, fetchWeatherDetails } from "./client";
import { buildRareItemEmbed, buildShopOpeningEmbed, buildWeatherEmbed } from "./embeds";
import { startReminderControls } from "./reminderControls";
import { createReminderList, type ReminderList } from "./reminderList";
import { findOpenShopNames, findRareItems, hasRotated } from "./rotation";
import type { LiveSnapshot, ItemCatalog, Shop, ShopItem, WeatherDetails } from "./types";

const CALM_WEATHER = "Clear Skies";
const ANNOUNCED_SHOP_NAMES = ["dawn", "amber"];
const CATALOGED_ITEM_TYPES = ["Seed", "Egg"];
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
}

interface WatcherState {
  itemCatalog: ItemCatalog | null;
  lastWeather: string | null;
  alertedRestocks: Map<string, number | null> | null;
  announcedOpenShops: Set<string> | null;
  reportedErrors: Map<string, string>;
}

interface WatcherContext {
  client: Client;
  options: MagicGardenWatcherOptions;
  reminderList: ReminderList;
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
  const isStale = shop.items.some(({ itemType, name }) => itemType !== null && CATALOGED_ITEM_TYPES.includes(itemType) && !itemCatalog?.has(name));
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

async function alertWeather({ client, options, state }: WatcherContext, weather: string | null): Promise<void> {
  if (weather === null || weather === state.lastWeather) return;
  const isBaseline = state.lastWeather === null;
  if (!isBaseline && weather !== CALM_WEATHER) {
    const channel = await fetchSendableChannel(client, options.alertChannelId);
    const details = await loadWeatherDetails(state, weather);
    await channel.send({ embeds: [buildWeatherEmbed(weather, details)] });
  }
  state.lastWeather = weather;
}

function buildSubscriberPing(reminderList: ReminderList, shopItems: readonly ShopItem[], roleIds: readonly string[] = []): Pick<BaseMessageOptions, "content" | "allowedMentions"> {
  const subscribers = reminderList.getSubscribers();
  const subscriberIds = [...new Set(shopItems.flatMap(({ displayName }) => subscribers?.get(displayName) ?? []))].slice(0, MAX_PINGS_PER_MESSAGE);
  const mentions = [...roleIds.map((roleId) => roleMention(roleId)), ...subscriberIds.map((userId) => userMention(userId))];
  return { content: mentions.join(" "), allowedMentions: { users: subscriberIds, roles: roleIds } };
}

async function sendRareItemAlert(context: WatcherContext, shop: Shop): Promise<void> {
  const { client, options, reminderList, state } = context;
  const itemCatalog = await loadItemCatalog(state, shop);
  const subscribers = reminderList.getSubscribers() ?? new Map<string, readonly string[]>();
  const requestedItemNames = [...subscribers].filter(([, userIds]) => userIds.length).map(([itemName]) => itemName);
  const alertItems = findRareItems(shop, itemCatalog, options.rareRarities, [...options.rareEggNames, ...requestedItemNames]);
  if (alertItems.length === 0) return;
  const rareShopItems = findRareItems(shop, itemCatalog, options.rareRarities, options.rareEggNames).map(({ shopItem }) => shopItem);

  const channel = await fetchSendableChannel(client, options.alertChannelId);
  for (let start = 0; start < alertItems.length; start += MAX_EMBEDS_PER_MESSAGE) {
    const messageItems = alertItems.slice(start, start + MAX_EMBEDS_PER_MESSAGE);
    const embeds = messageItems.map((alertItem) => buildRareItemEmbed(alertItem, shop.nextRestockAtMs));
    const messageShopItems = messageItems.map(({ shopItem }) => shopItem);
    const hasRareItem = messageShopItems.some((shopItem) => rareShopItems.includes(shopItem));
    const ping = buildSubscriberPing(reminderList, messageShopItems, hasRareItem ? [options.rareItemRoleId] : []);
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
    if (ANNOUNCED_SHOP_NAMES.includes(shopName)) continue;
    if (!shop.isOpen) {
      alertedRestocks.set(shopName, null);
    } else if (hasRotated(alertedRestocks.get(shopName), shop)) {
      await sendRareItemAlert(context, shop);
      alertedRestocks.set(shopName, shop.nextRestockAtMs);
    }
  }
}

async function announceShopOpenings({ client, options, reminderList, state }: WatcherContext, shops: LiveSnapshot["shops"]): Promise<void> {
  const openShopNames = findOpenShopNames(shops, ANNOUNCED_SHOP_NAMES);
  const previouslyAnnounced = state.announcedOpenShops ?? new Set(openShopNames);
  const announcedOpenShops = new Set(openShopNames.filter((shopName) => previouslyAnnounced.has(shopName)));
  state.announcedOpenShops = announcedOpenShops;

  for (const shopName of openShopNames) {
    const shop = shops[shopName];
    if (!shop || announcedOpenShops.has(shopName)) continue;
    const itemCatalog = await loadItemCatalog(state, shop);
    const channel = await fetchSendableChannel(client, options.alertChannelId);
    await channel.send({ ...buildSubscriberPing(reminderList, shop.items), embeds: [buildShopOpeningEmbed(shop, shopName, itemCatalog)] });
    announcedOpenShops.add(shopName);
  }
}

async function runAlertSteps(context: WatcherContext, snapshot: LiveSnapshot): Promise<void> {
  const { state } = context;
  await runStep(state, "weather alert", () => alertWeather(context, snapshot.weather));
  await runStep(state, "rare item alert", () => alertRareItems(context, snapshot.shops));
  await runStep(state, "shop opening", () => announceShopOpenings(context, snapshot.shops));
}

export function startMagicGardenWatcher(client: Client, options: MagicGardenWatcherOptions): void {
  if (!options.alertChannelId) {
    console.warn("[magic garden] No channel ID configured, watcher will not start.");
    return;
  }

  const state: WatcherState = {
    itemCatalog: null,
    lastWeather: null,
    alertedRestocks: null,
    announcedOpenShops: null,
    reportedErrors: new Map(),
  };
  const reminderList = createReminderList(client, options.reminderChannelId, options.defaultReminderItems);
  startReminderControls(client, reminderList);
  const context: WatcherContext = { client, options, reminderList, state };
  let isPolling = false;

  async function poll(): Promise<void> {
    if (isPolling) return;
    isPolling = true;

    try {
      await runStep(state, "reminder list", () => reminderList.load());
      await runStep(state, "snapshot", async () => runAlertSteps(context, await fetchLiveSnapshot()));
    } finally {
      isPolling = false;
    }
  }

  void poll();
  setInterval(() => void poll(), options.intervalMs);
}
