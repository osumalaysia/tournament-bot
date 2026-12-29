import { MAGIC_GARDEN } from "../config";
import type { LiveSnapshot, ItemCatalog, ItemDetails, LastStockTimes, Mutation, Shop, ShopItem, SoldItem, WeatherDetails } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;
const STOCK_HISTORY_START = "2025-07-01";
const CURRENT_RESTOCK_WINDOW_MS = 4 * 60_000;
const WEATHER_DURATION_MS = 10 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

async function fetchJson(path: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${MAGIC_GARDEN.API_URL}${path}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Magic Garden API ${path} failed with status ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body)) {
    throw new Error(`Magic Garden API ${path} returned a non-object body`);
  }
  return body;
}

function parseShopItem(value: unknown): ShopItem[] {
  if (!isRecord(value)) return [];
  const { name, displayName, itemType, stock } = value;
  if (typeof name !== "string" || typeof displayName !== "string" || typeof stock !== "number") {
    return [];
  }
  return [{ name, displayName, itemType: readString(itemType), stock }];
}

function parseTimestampMs(value: unknown): number | null {
  const timestampMs = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(timestampMs) ? null : timestampMs;
}

function parseShops(value: Record<string, unknown>): Record<string, Shop> {
  const shops: Record<string, Shop> = {};
  for (const [shopName, shop] of Object.entries(value)) {
    if (!isRecord(shop) || typeof shop.open !== "boolean" || !Array.isArray(shop.items)) continue;
    shops[shopName] = {
      isOpen: shop.open,
      nextRestockAtMs: parseTimestampMs(shop.nextRestockAt),
      items: shop.items.flatMap(parseShopItem),
    };
  }
  return shops;
}

export async function fetchLiveSnapshot(): Promise<LiveSnapshot> {
  const body = await fetchJson("/live");
  if (!isRecord(body.shops)) {
    throw new Error("Magic Garden API /live has no shop data yet (shops is null or invalid)");
  }
  return { weather: readString(body.weather), shops: parseShops(body.shops) };
}

function parseItemDetails(value: unknown): ItemDetails | null {
  if (!isRecord(value)) return null;
  const { rarity, coinPrice, sprite } = value;
  if (typeof rarity !== "string") return null;
  return { rarity, priceInCoins: typeof coinPrice === "number" ? coinPrice : null, spriteUrl: readString(sprite) };
}

async function fetchItemEntries(): Promise<[string, unknown][]> {
  const [plants, ...otherCatalogs] = await Promise.all(["/data/plants", "/data/eggs", "/data/items", "/data/decors"].map(fetchJson));
  const seedEntries = Object.entries(plants ?? {}).map(([plantName, plant]): [string, unknown] => [plantName, isRecord(plant) ? plant.seed : null]);
  return [...seedEntries, ...otherCatalogs.flatMap((catalog) => Object.entries(catalog))];
}

export async function fetchItemCatalog(): Promise<ItemCatalog> {
  const catalog = new Map<string, ItemDetails>();
  for (const [itemName, item] of await fetchItemEntries()) {
    const details = parseItemDetails(item);
    if (details) catalog.set(itemName, details);
  }
  return catalog;
}

function parseSoldItem(itemId: string, value: unknown): SoldItem[] {
  if (!isRecord(value) || typeof value.name !== "string" || !Array.isArray(value.eligibleShops)) return [];
  const shopName = readString(value.eligibleShops[0]);
  return shopName === null ? [] : [{ itemId, name: value.name, shopName, rarity: readString(value.rarity) ?? "Other" }];
}

export async function fetchSoldItems(): Promise<SoldItem[]> {
  return (await fetchItemEntries()).flatMap(([itemId, item]) => parseSoldItem(itemId, item));
}

export async function assertLiveDataIsFresh(): Promise<void> {
  const { stale: isStale } = await fetchJson("/live/health");
  if (isStale === true) throw new Error("Magic Garden API is serving old shop data, alerts may be missed");
}

export async function fetchPreviousStockTimeMs(shopName: string, itemName: string): Promise<number | null> {
  const query = new URLSearchParams({ shop: shopName, ids: itemName, from: STOCK_HISTORY_START, order: "desc", limit: "2" });
  const { events } = await fetchJson(`/stats/items/events?${query}`);
  if (!Array.isArray(events)) return null;
  const currentRestockStartMs = Date.now() - CURRENT_RESTOCK_WINDOW_MS;
  const stockTimesMs = events.filter(isRecord).flatMap(({ restocked_at: restockedAtMs }) => (typeof restockedAtMs === "number" ? [restockedAtMs] : []));
  return stockTimesMs.find((stockTimeMs) => stockTimeMs < currentRestockStartMs) ?? null;
}

async function fetchShopLastStockTimes(shopName: string, soldItems: readonly SoldItem[]): Promise<[string, number][]> {
  const query = new URLSearchParams({ shop: shopName.toLowerCase(), from: STOCK_HISTORY_START });
  const { items } = await fetchJson(`/stats/items?${query}`);
  if (!Array.isArray(items)) throw new Error(`Magic Garden API has no stock history for the ${shopName} shop`);
  const shopStats = items.filter(isRecord);
  return soldItems
    .filter((soldItem) => soldItem.shopName === shopName)
    .flatMap(({ itemId, name }): [string, number][] => {
      const lastSeenMs = shopStats.find(({ item_id: statsItemId }) => statsItemId === itemId)?.last_seen;
      return typeof lastSeenMs === "number" ? [[name, lastSeenMs]] : [];
    });
}

export async function fetchLastStockTimes(soldItems: readonly SoldItem[]): Promise<LastStockTimes> {
  const shopNames = [...new Set(soldItems.map(({ shopName }) => shopName))];
  const lastStockTimes = new Map<string, number>();
  // The API scans the full history per request, so parallel requests slow each other past the timeout.
  for (const shopName of shopNames) {
    for (const [itemName, lastSeenMs] of await fetchShopLastStockTimes(shopName, soldItems)) lastStockTimes.set(itemName, lastSeenMs);
  }
  return lastStockTimes;
}

function parseMutation(mutationId: string, value: unknown): Mutation {
  const { name, coinMultiplier } = isRecord(value) ? value : {};
  return { name: readString(name) ?? mutationId, valueMultiplier: typeof coinMultiplier === "number" ? coinMultiplier : null };
}

function parseWeatherEndMs(events: unknown, weather: string): number | null {
  const latestEvent: unknown = Array.isArray(events) ? events[0] : null;
  if (!isRecord(latestEvent) || latestEvent.weather !== weather || latestEvent.in_progress !== true) return null;
  return typeof latestEvent.started_at === "number" ? latestEvent.started_at + WEATHER_DURATION_MS : null;
}

export async function fetchWeatherDetails(weather: string): Promise<WeatherDetails> {
  const [{ events }, weatherCatalog, mutationCatalog] = await Promise.all([
    fetchJson("/stats/weather/events?order=desc&limit=1"),
    fetchJson("/data/weathers"),
    fetchJson("/data/mutations"),
  ]);
  const catalogEntry = Object.values(weatherCatalog).filter(isRecord).find(({ name }) => name === weather);
  const mutationId = isRecord(catalogEntry?.mutator) ? readString(catalogEntry.mutator.mutation) : null;
  return {
    mutation: mutationId === null ? null : parseMutation(mutationId, mutationCatalog[mutationId]),
    endsAtMs: parseWeatherEndMs(events, weather),
    spriteUrl: readString(catalogEntry?.sprite),
  };
}
