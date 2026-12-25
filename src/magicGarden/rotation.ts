import type { RareItem, ItemCatalog, Shop } from "./types";

const RARITY_ALERT_ITEM_TYPES = ["Seed", "Egg"];
const RESTOCK_MARK_INTERVAL_MS = 5 * 60_000;
const FAST_CHECK_WINDOW_MS = 10_000;
const FAST_CHECK_INTERVAL_MS = 1_000;

export function getNextCheckDelayMs(nowMs: number, intervalMs: number): number {
  const sinceMarkMs = nowMs % RESTOCK_MARK_INTERVAL_MS;
  if (sinceMarkMs < FAST_CHECK_WINDOW_MS) return Math.min(FAST_CHECK_INTERVAL_MS, intervalMs);
  return Math.min(intervalMs, RESTOCK_MARK_INTERVAL_MS - sinceMarkMs);
}

export function hasRotated(previousRestockAtMs: number | null | undefined, shop: Shop): boolean {
  return shop.isOpen && shop.nextRestockAtMs !== null && shop.nextRestockAtMs !== previousRestockAtMs;
}

export function findOpenShopNames(shops: Record<string, Shop>, shopNames: readonly string[]): string[] {
  return shopNames.filter((shopName) => shops[shopName]?.isOpen);
}

export function findRareItems(shop: Shop, itemCatalog: ItemCatalog, rareRarities: readonly string[], rareItemNames: readonly string[]): RareItem[] {
  const rareItems = shop.items.flatMap((shopItem) => {
    const details = itemCatalog.get(shopItem.name);
    if (shopItem.stock <= 0 || !details) return [];
    const hasRareRarity = RARITY_ALERT_ITEM_TYPES.includes(shopItem.itemType ?? "") && rareRarities.includes(details.rarity);
    const isRare = hasRareRarity || rareItemNames.includes(shopItem.name) || rareItemNames.includes(shopItem.displayName);
    return isRare ? [{ shopItem, details }] : [];
  });
  return rareItems.sort((first, second) => (second.details.priceInCoins ?? 0) - (first.details.priceInCoins ?? 0));
}
