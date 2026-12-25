import type { RareItem, ItemCatalog, Shop } from "./types";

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
    const isRare = rareRarities.includes(details.rarity) || rareItemNames.includes(shopItem.name) || rareItemNames.includes(shopItem.displayName);
    return isRare ? [{ shopItem, details }] : [];
  });
  return rareItems.sort((first, second) => second.details.priceInCoins - first.details.priceInCoins);
}
