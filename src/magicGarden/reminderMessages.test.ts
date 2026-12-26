import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ITEM_LIST, RARE_ITEM_LIST, ROLE_PING_LIST, buildListDescription, buildListMessage } from "./reminderMessages";

const LAST_STOCK_TIME_MS = 1_800_000_000_000;

function describeList(itemCount: number): string {
  const itemNames = Array.from({ length: itemCount }, (_, itemIndex) => `Long Garden Item Name ${itemIndex}`);
  const subscribers = new Map(itemNames.map((itemName) => [itemName, ["123456789012345678"]]));
  return buildListDescription(ITEM_LIST, subscribers, [], new Map(itemNames.map((itemName) => [itemName, LAST_STOCK_TIME_MS])));
}

describe("buildListDescription", () => {
  it("shows stock times before the people in the personal list", () => {
    assert.match(describeList(1), /- Other - <t:1800000000:R>: <@123456789012345678>$/);
  });

  it("drops the stock times when they would push the list over the Discord limit", () => {
    const listText = describeList(55);
    assert.ok(listText.length <= 4096);
    assert.doesNotMatch(listText, /<t:/);
  });
});

describe("buildListMessage", () => {
  it("shows no components on the rare item list", () => {
    assert.deepEqual(buildListMessage(RARE_ITEM_LIST, new Map(), []).components, []);
  });

  it("keeps the button row on the role ping list", () => {
    assert.equal(buildListMessage(ROLE_PING_LIST, new Map(), []).components?.length, 1);
  });
});
