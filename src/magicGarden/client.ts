import { MAGIC_GARDEN } from "../config";
import type { LiveSnapshot, ItemCatalog, ItemDetails, Shop, ShopItem, WeatherDetails } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;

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
  if (typeof rarity !== "string" || typeof coinPrice !== "number") return null;
  return { rarity, priceInCoins: coinPrice, spriteUrl: readString(sprite) };
}

async function fetchItemEntries(): Promise<[string, unknown][]> {
  const [plants, eggs] = await Promise.all([fetchJson("/data/plants"), fetchJson("/data/eggs")]);
  const seedEntries = Object.entries(plants).map(([plantName, plant]): [string, unknown] => [plantName, isRecord(plant) ? plant.seed : null]);
  return [...seedEntries, ...Object.entries(eggs)];
}

export async function fetchItemCatalog(): Promise<ItemCatalog> {
  const catalog = new Map<string, ItemDetails>();
  for (const [itemName, item] of await fetchItemEntries()) {
    const details = parseItemDetails(item);
    if (details) catalog.set(itemName, details);
  }
  return catalog;
}

function parseSoldItemName(value: unknown): string[] {
  if (!isRecord(value) || typeof value.name !== "string") return [];
  return Array.isArray(value.eligibleShops) && value.eligibleShops.length ? [value.name] : [];
}

export async function fetchSoldItemNames(): Promise<string[]> {
  return (await fetchItemEntries()).flatMap(([, item]) => parseSoldItemName(item));
}

export async function fetchWeatherDetails(weather: string): Promise<WeatherDetails> {
  const [{ now }, weatherCatalog] = await Promise.all([fetchJson("/weather-station/now"), fetchJson("/data/weathers")]);
  const catalogEntry = Object.values(weatherCatalog).filter(isRecord).find(({ name }) => name === weather);
  const isStillActive = isRecord(now) && now.weather === weather;
  return {
    mutation: isRecord(catalogEntry?.mutator) ? readString(catalogEntry.mutator.mutation) : null,
    endsAtMs: isStillActive && typeof now.ended_at === "number" ? now.ended_at : null,
    spriteUrl: readString(catalogEntry?.sprite),
  };
}
