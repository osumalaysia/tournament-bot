import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatItemsByShop, listItemsByRarity, parseSubscribers } from "./reminders";
import type { SoldItem } from "./types";

const LAST_STOCK_TIME_MS = 1_800_000_000_000;
const SOLD_ITEMS: readonly SoldItem[] = [
  { itemId: "Starweaver", name: "Starweaver Pod", shopName: "Seed", rarity: "Celestial" },
  { itemId: "Lemon", name: "Lemon Seed", shopName: "Seed", rarity: "Divine" },
];
const SUBSCRIBERS = new Map([["Starweaver Pod", ["123"]], ["Lemon Seed", []]]);
const LAST_STOCK_TIMES = new Map([["Starweaver Pod", LAST_STOCK_TIME_MS]]);

describe("listItemsByRarity", () => {
  it("keeps only the listed rarities", () => {
    assert.deepEqual(listItemsByRarity(SOLD_ITEMS, ["Divine"]), new Map([["Lemon Seed", []]]));
  });
});

describe("formatItemsByShop", () => {
  it("shows the last stock time only for items that have one", () => {
    const listText = formatItemsByShop(SUBSCRIBERS, SOLD_ITEMS, false, LAST_STOCK_TIMES);
    assert.equal(listText, "__Seed shop__\n**Starweaver Pod** - Celestial - <t:1800000000:R>\n**Lemon Seed** - Divine");
  });

  it("can be read back from the message with stock times in it", () => {
    const listText = formatItemsByShop(SUBSCRIBERS, SOLD_ITEMS, true, LAST_STOCK_TIMES);
    assert.deepEqual(parseSubscribers(listText), SUBSCRIBERS);
  });
});
