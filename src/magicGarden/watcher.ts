import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  roleMention,
  type Client,
  type Message,
  type MessageCreateOptions,
  type SendableChannels,
} from "discord.js";
import { logErrorToDiscord } from "../utils/errorLogger";
import { fetchLiveSnapshot, fetchSeedCatalog, fetchWeatherDetails } from "./client";
import { buildRareSeedEmbed, buildShopOpeningEmbed, buildShopRestockEmbed, buildWeatherEmbed } from "./embeds";
import { findOpenShopNames, findRareSeeds, hasRotated } from "./rotation";
import type { LiveSnapshot, SeedCatalog, Shop, WeatherDetails } from "./types";

const CALM_WEATHER = "Clear Skies";
const BOARD_SHOP_NAME = "seed";
const ANNOUNCED_SHOP_NAMES = ["dawn", "amber"];
const MAX_EMBEDS_PER_MESSAGE = 10;
const UNKNOWN_WEATHER_DETAILS: WeatherDetails = { mutation: null, endsAtMs: null, spriteUrl: null };

export interface MagicGardenWatcherOptions {
  alertChannelId: string;
  alertRoleId: string;
  shopChannelId: string;
  intervalMs: number;
  rareRarities: readonly string[];
}

interface WatcherState {
  seedCatalog: SeedCatalog | null;
  lastWeather: string | null;
  alertedRestocks: Map<string, number | null> | null;
  announcedOpenShops: Set<string> | null;
  boardRestockAtMs: number | null;
  boardMessage: Message | null;
  reportedErrors: Map<string, string>;
}

type BoardPayload = Required<Pick<MessageCreateOptions, "embeds">>;

interface WatcherContext {
  client: Client;
  options: MagicGardenWatcherOptions;
  state: WatcherState;
}

async function reportOnce(state: WatcherState, step: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  if (state.reportedErrors.get(step) === message) return;
  state.reportedErrors.set(step, message);
  await logErrorToDiscord(`magic garden ${step}`, error);
}

async function runStep(state: WatcherState, step: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
    state.reportedErrors.delete(step);
  } catch (error) {
    await reportOnce(state, step, error);
  }
}

async function fetchSendableChannel(client: Client, channelId: string): Promise<SendableChannels> {
  const channel = await client.channels.fetch(channelId).catch((error: unknown) => {
    throw new Error(`Cannot reach channel ${channelId}`, { cause: error });
  });
  if (!channel?.isSendable()) throw new Error(`Cannot send to channel ${channelId}`);
  return channel;
}

async function loadSeedCatalog(state: WatcherState, shop: Shop): Promise<SeedCatalog> {
  const { seedCatalog } = state;
  const isStale = shop.items.some((shopItem) => shopItem.itemType === "Seed" && !seedCatalog?.has(shopItem.name));
  if (seedCatalog && !isStale) return seedCatalog;
  state.seedCatalog = await fetchSeedCatalog();
  return state.seedCatalog;
}

async function loadWeatherDetails(state: WatcherState, weather: string): Promise<WeatherDetails> {
  const step = "weather details";
  try {
    const details = await fetchWeatherDetails(weather);
    state.reportedErrors.delete(step);
    return details;
  } catch (error) {
    await reportOnce(state, step, error);
    return UNKNOWN_WEATHER_DETAILS;
  }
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

function buildRoleMention(roleId: string): Pick<MessageCreateOptions, "content" | "allowedMentions"> {
  if (!roleId) return { allowedMentions: { parse: [] } };
  return { content: roleMention(roleId), allowedMentions: { roles: [roleId] } };
}

async function sendRareSeedAlert(context: WatcherContext, shopName: string, shop: Shop): Promise<void> {
  const { client, options, state } = context;
  const seedCatalog = await loadSeedCatalog(state, shop);
  const rareSeeds = findRareSeeds(shop, seedCatalog, options.rareRarities).slice(0, MAX_EMBEDS_PER_MESSAGE);
  if (rareSeeds.length === 0) return;

  const channel = await fetchSendableChannel(client, options.alertChannelId);
  const embeds = rareSeeds.map((rareSeed) => buildRareSeedEmbed(rareSeed, shopName, shop.nextRestockAtMs));
  await channel.send({ ...buildRoleMention(options.alertRoleId), embeds });
}

function recordBaselineRestocks(shops: LiveSnapshot["shops"]): Map<string, number | null> {
  return new Map(Object.entries(shops).map(([shopName, shop]) => [shopName, shop.isOpen ? shop.nextRestockAtMs : null]));
}

async function alertRareSeeds(context: WatcherContext, shops: LiveSnapshot["shops"]): Promise<void> {
  const { alertedRestocks } = context.state;
  if (!alertedRestocks) {
    context.state.alertedRestocks = recordBaselineRestocks(shops);
    return;
  }

  for (const [shopName, shop] of Object.entries(shops)) {
    if (!shop.isOpen) {
      alertedRestocks.set(shopName, null);
    } else if (hasRotated(alertedRestocks.get(shopName), shop)) {
      await sendRareSeedAlert(context, shopName, shop);
      alertedRestocks.set(shopName, shop.nextRestockAtMs);
    }
  }
}

async function editBoardMessage(boardMessage: Message, payload: BoardPayload): Promise<boolean> {
  try {
    await boardMessage.edit(payload);
    return true;
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage) return false;
    throw error;
  }
}

async function updateShopBoard({ client, options, state }: WatcherContext, shop: Shop | undefined): Promise<void> {
  if (!shop) return;
  if (!shop.isOpen) state.boardRestockAtMs = null;
  if (!hasRotated(state.boardRestockAtMs, shop)) return;

  const payload = { embeds: [buildShopRestockEmbed(shop, await loadSeedCatalog(state, shop))] };
  const isEdited = state.boardMessage !== null && (await editBoardMessage(state.boardMessage, payload));
  if (!isEdited) {
    const channel = await fetchSendableChannel(client, options.shopChannelId);
    state.boardMessage = await channel.send(payload);
  }
  state.boardRestockAtMs = shop.nextRestockAtMs;
}

async function announceShopOpenings({ client, options, state }: WatcherContext, shops: LiveSnapshot["shops"]): Promise<void> {
  const openShopNames = findOpenShopNames(shops, ANNOUNCED_SHOP_NAMES);
  const previouslyAnnounced = state.announcedOpenShops ?? new Set(openShopNames);
  const announcedOpenShops = new Set(openShopNames.filter((shopName) => previouslyAnnounced.has(shopName)));
  state.announcedOpenShops = announcedOpenShops;

  for (const shopName of openShopNames) {
    const shop = shops[shopName];
    if (!shop || announcedOpenShops.has(shopName)) continue;
    const seedCatalog = await loadSeedCatalog(state, shop);
    const channel = await fetchSendableChannel(client, options.shopChannelId);
    await channel.send({ ...buildRoleMention(options.alertRoleId), embeds: [buildShopOpeningEmbed(shop, shopName, seedCatalog)] });
    announcedOpenShops.add(shopName);
  }
}

async function runAlertSteps(context: WatcherContext, snapshot: LiveSnapshot): Promise<void> {
  const { options, state } = context;
  if (options.alertChannelId) {
    await runStep(state, "weather alert", () => alertWeather(context, snapshot.weather));
    await runStep(state, "rare seed alert", () => alertRareSeeds(context, snapshot.shops));
  }
  if (options.shopChannelId) {
    await runStep(state, "shop opening", () => announceShopOpenings(context, snapshot.shops));
    await runStep(state, "shop board", () => updateShopBoard(context, snapshot.shops[BOARD_SHOP_NAME]));
  }
}

export function startMagicGardenWatcher(client: Client, options: MagicGardenWatcherOptions): void {
  if (!options.alertChannelId && !options.shopChannelId) {
    console.warn("[magic garden] No channel ID configured, watcher will not start.");
    return;
  }

  const state: WatcherState = {
    seedCatalog: null,
    lastWeather: null,
    alertedRestocks: null,
    announcedOpenShops: null,
    boardRestockAtMs: null,
    boardMessage: null,
    reportedErrors: new Map(),
  };
  const context: WatcherContext = { client, options, state };
  let isPolling = false;

  async function poll(): Promise<void> {
    if (isPolling) return;
    isPolling = true;

    try {
      await runStep(state, "snapshot", async () => runAlertSteps(context, await fetchLiveSnapshot()));
    } finally {
      isPolling = false;
    }
  }

  void poll();
  setInterval(() => void poll(), options.intervalMs);
}
