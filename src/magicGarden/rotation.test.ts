import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findOpenShopNames, findRareSeeds, hasRotated } from "./rotation";
import type { SeedCatalog, Shop, ShopItem } from "./types";

const RESTOCK_AT_MS = 1_800_000_000_000;
const NEXT_RESTOCK_AT_MS = RESTOCK_AT_MS + 300_000;
const RARE_RARITIES = ["Divine", "Celestial"];

const SEED_CATALOG: SeedCatalog = new Map([
  ["Carrot", { rarity: "Common", priceInCoins: 10, spriteUrl: null }],
  ["Starweaver", { rarity: "Celestial", priceInCoins: 1_000_000, spriteUrl: null }],
  ["Sunflower", { rarity: "Divine", priceInCoins: 100_000, spriteUrl: null }],
]);

function createSeed(name: string, stock = 1): ShopItem {
  return { name, displayName: `${name} Seed`, itemType: "Seed", stock };
}

function createShop(overrides: Partial<Shop> = {}): Shop {
  return { isOpen: true, nextRestockAtMs: RESTOCK_AT_MS, items: [], ...overrides };
}

describe("hasRotated", () => {
  it("is false when the restock time is unchanged", () => {
    assert.equal(hasRotated(RESTOCK_AT_MS, createShop()), false);
  });

  it("is true when the restock time changed", () => {
    assert.equal(hasRotated(RESTOCK_AT_MS, createShop({ nextRestockAtMs: NEXT_RESTOCK_AT_MS })), true);
  });

  it("is true on first sight of a shop, including one that was closed", () => {
    assert.equal(hasRotated(undefined, createShop()), true);
    assert.equal(hasRotated(null, createShop()), true);
  });

  it("is false when the shop is closed", () => {
    assert.equal(hasRotated(undefined, createShop({ isOpen: false })), false);
  });

  it("is false when an open shop has no restock time", () => {
    assert.equal(hasRotated(RESTOCK_AT_MS, createShop({ nextRestockAtMs: null })), false);
  });
});

describe("findOpenShopNames", () => {
  it("keeps only listed shops that are open, even without a restock time", () => {
    const shops = { seed: createShop(), dawn: createShop({ isOpen: false }), amber: createShop({ nextRestockAtMs: null }) };
    assert.deepEqual(findOpenShopNames(shops, ["dawn", "amber", "missing"]), ["amber"]);
  });
});

describe("findRareSeeds", () => {
  it("keeps only in-stock seeds of the listed rarities, most expensive first", () => {
    const shop = createShop({ items: [createSeed("Carrot"), createSeed("Sunflower"), createSeed("Starweaver")] });
    const rareNames = findRareSeeds(shop, SEED_CATALOG, RARE_RARITIES).map((rareSeed) => rareSeed.seed.name);
    assert.deepEqual(rareNames, ["Starweaver", "Sunflower"]);
  });

  it("skips rare seeds that are out of stock", () => {
    const shop = createShop({ items: [createSeed("Starweaver", 0)] });
    assert.deepEqual(findRareSeeds(shop, SEED_CATALOG, RARE_RARITIES), []);
  });

  it("skips seeds missing from the catalog", () => {
    const shop = createShop({ items: [createSeed("Moonbinder")] });
    assert.deepEqual(findRareSeeds(shop, SEED_CATALOG, RARE_RARITIES), []);
  });
});
