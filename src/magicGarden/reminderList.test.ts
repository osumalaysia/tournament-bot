import * as assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { Collection, type BaseMessageOptions, type Client, type EmbedBuilder } from "discord.js";
import { createReminderList } from "./reminderList";
import { RARE_ITEM_LIST, ROLE_PING_LIST } from "./reminderMessages";

const BOT_USER_ID = "1000";
const STARTED_AT_MS = 1_800_000_000_000;
const LAST_SEEN_MS = STARTED_AT_MS - 60_000;
const PAST_REFRESH_INTERVAL_MS = 5 * 60_000 + 1;

interface GameItem {
  name: string;
  rarity: string;
  eligibleShops: string[];
}

interface FakeMessage {
  id: string;
  author: { id: string };
  embeds: { title: string | undefined; description: string | undefined }[];
  edit: (payload: BaseMessageOptions) => Promise<FakeMessage>;
}

const originalFetch = globalThis.fetch;
let plants: Record<string, GameItem>;
let nowMs: number;

function createItem(name: string, rarity: string): GameItem {
  return { name, rarity, eligibleShops: ["Seed"] };
}

function buildApiBody(url: URL): unknown {
  if (url.pathname.endsWith("/data/plants")) {
    return Object.fromEntries(Object.entries(plants).map(([itemId, seed]) => [itemId, { seed }]));
  }
  if (url.pathname.endsWith("/stats/items")) {
    return { items: Object.keys(plants).map((itemId) => ({ item_id: itemId, last_seen: LAST_SEEN_MS })) };
  }
  return {};
}

function readEmbeds(payload: BaseMessageOptions): FakeMessage["embeds"] {
  return (payload.embeds ?? []).map((embed) => {
    const { title, description } = (embed as EmbedBuilder).data;
    return { title, description };
  });
}

function createFakeDiscord(existingList?: { title: string; description: string }) {
  const counts = { sends: 0, edits: 0 };
  const messages = new Collection<string, FakeMessage>();

  function storeMessage(embeds: FakeMessage["embeds"]): FakeMessage {
    const message: FakeMessage = {
      id: String(messages.size + 1),
      author: { id: BOT_USER_ID },
      embeds,
      edit: async (payload) => {
        counts.edits += 1;
        message.embeds = readEmbeds(payload);
        return message;
      },
    };
    messages.set(message.id, message);
    return message;
  }

  if (existingList) storeMessage([existingList]);
  const channel = {
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => messages },
    send: async (payload: BaseMessageOptions) => {
      counts.sends += 1;
      return storeMessage(readEmbeds(payload));
    },
  };
  const client = {
    isReady: () => true,
    on: () => undefined,
    user: { id: BOT_USER_ID },
    channels: { fetch: async () => channel },
  } as unknown as Client;
  const readText = (): string => messages.first()?.embeds[0]?.description ?? "";
  return { client, counts, readText };
}

beforeEach(() => {
  plants = {
    Carrot: createItem("Carrot Seed", "Common"),
    Sunflower: createItem("Sunflower Seed", "Divine"),
    Starweaver: createItem("Starweaver Pod", "Celestial"),
    Lychee: createItem("Lychee Pit", "Mythic"),
    Mushroom: createItem("Mushroom Spore", "Legendary"),
  };
  nowMs = STARTED_AT_MS;
  mock.method(Date, "now", () => nowMs);
  globalThis.fetch = async (input) => Response.json(buildApiBody(new URL(input instanceof Request ? input.url : input)));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restoreAll();
});

describe("rare item list", () => {
  it("lists only Celestial, Divine and Mythic items", async () => {
    const { client, readText } = createFakeDiscord();
    await createReminderList(client, "channel", RARE_ITEM_LIST, []).load();

    for (const itemName of ["Sunflower Seed", "Starweaver Pod", "Lychee Pit"]) assert.ok(readText().includes(itemName), itemName);
    assert.ok(!readText().includes("Carrot Seed"));
    assert.ok(!readText().includes("Mushroom Spore"));
  });

  it("edits the existing message and drops an outdated item", async () => {
    const { client, counts, readText } = createFakeDiscord({ title: RARE_ITEM_LIST.title, description: "**Retired Pod** - Divine" });
    await createReminderList(client, "channel", RARE_ITEM_LIST, []).load();

    assert.equal(counts.sends, 0);
    assert.equal(counts.edits, 1);
    assert.ok(!readText().includes("Retired Pod"));
    assert.ok(readText().includes("Sunflower Seed"));
  });

  it("adds stock times on refresh and does not edit when nothing changed", async () => {
    const { client, counts, readText } = createFakeDiscord();
    const rareItemList = createReminderList(client, "channel", RARE_ITEM_LIST, []);
    await rareItemList.load();
    await rareItemList.refreshStockTimes();
    assert.ok(readText().includes(`<t:${Math.floor(LAST_SEEN_MS / 1000)}:R>`));

    const editsAfterFirstRefresh = counts.edits;
    nowMs += PAST_REFRESH_INTERVAL_MS;
    await rareItemList.refreshStockTimes();
    assert.equal(counts.edits, editsAfterFirstRefresh);
  });

  it("shows an item added to the game at the next due refresh", async () => {
    const { client, readText } = createFakeDiscord();
    const rareItemList = createReminderList(client, "channel", RARE_ITEM_LIST, []);
    await rareItemList.load();
    await rareItemList.refreshStockTimes();

    plants.Moonbinder = createItem("Moonbinder Pod", "Celestial");
    nowMs += PAST_REFRESH_INTERVAL_MS;
    await rareItemList.refreshStockTimes();
    assert.ok(readText().includes("Moonbinder Pod"));
  });
});

describe("role ping list", () => {
  it("keeps the items saved in its existing message", async () => {
    const { client, readText } = createFakeDiscord({ title: ROLE_PING_LIST.title, description: "**Carrot Seed** - Common" });
    await createReminderList(client, "channel", ROLE_PING_LIST, ["Starweaver Pod"]).load();

    assert.ok(readText().includes("Carrot Seed"));
    assert.ok(!readText().includes("Starweaver Pod"));
  });
});
