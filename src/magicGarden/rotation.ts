import type { RareSeed, SeedCatalog, Shop } from "./types";

export function hasRotated(previousRestockAtMs: number | null | undefined, shop: Shop): boolean {
  return shop.isOpen && shop.nextRestockAtMs !== null && shop.nextRestockAtMs !== previousRestockAtMs;
}

export function findOpenShopNames(shops: Record<string, Shop>, shopNames: readonly string[]): string[] {
  return shopNames.filter((shopName) => shops[shopName]?.isOpen);
}

export function findRareSeeds(shop: Shop, seedCatalog: SeedCatalog, rareRarities: readonly string[]): RareSeed[] {
  const rareSeeds = shop.items.flatMap((shopItem) => {
    const details = seedCatalog.get(shopItem.name);
    const isRareInStock = shopItem.stock > 0 && details !== undefined && rareRarities.includes(details.rarity);
    return isRareInStock ? [{ seed: shopItem, details }] : [];
  });
  return rareSeeds.sort((first, second) => second.details.priceInCoins - first.details.priceInCoins);
}
