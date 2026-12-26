import { DiscordAPIError, PermissionFlagsBits, RESTJSONErrorCodes, type Client, type GuildTextBasedChannel, type Message } from "discord.js";
import { logErrorToDiscord } from "../utils/errorLogger";
import { fetchLastStockTimes, fetchSoldItems } from "./client";
import { buildListDescription, buildListMessage, type ReminderListKind } from "./reminderMessages";
import { listItemsByRarity, parseSubscribers, sortItemsByShop, type ReminderSubscribers } from "./reminders";
import type { LastStockTimes, SoldItem } from "./types";

const MESSAGES_PER_PAGE = 100;
const STOCK_TIMES_REFRESH_INTERVAL_MS = 5 * 60_000;
const REQUIRED_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory,
];

interface LoadedList {
  channel: GuildTextBasedChannel;
  message: Message;
  subscribers: ReminderSubscribers;
  soldItems: readonly SoldItem[];
}

export interface ReminderList {
  kind: ReminderListKind;
  load: () => Promise<void>;
  getSubscribers: () => ReminderSubscribers | null;
  update: (applyChange: (subscribers: ReminderSubscribers) => ReminderSubscribers) => Promise<ReminderSubscribers>;
  refreshStockTimes: () => Promise<void>;
}

async function findListMessage(channel: GuildTextBasedChannel, botUserId: string, listTitle: string): Promise<Message | null> {
  let oldestMessageId: string | undefined;
  while (true) {
    const messages = await channel.messages.fetch({ limit: MESSAGES_PER_PAGE, ...(oldestMessageId ? { before: oldestMessageId } : {}) });
    const listMessage = messages.find(({ author, embeds }) => author.id === botUserId && embeds[0]?.title === listTitle);
    if (listMessage) return listMessage;
    if (messages.size < MESSAGES_PER_PAGE) return null;
    oldestMessageId = messages.lastKey();
  }
}

function arrangeItems(kind: ReminderListKind, subscribers: ReminderSubscribers, soldItems: readonly SoldItem[]): ReminderSubscribers {
  return kind.hasFixedEntries ? subscribers : sortItemsByShop(subscribers, soldItems);
}

async function refreshSoldItems(kind: ReminderListKind, knownSoldItems: readonly SoldItem[], itemNames: readonly string[]): Promise<readonly SoldItem[]> {
  const isEveryItemKnown = itemNames.every((itemName) => knownSoldItems.some(({ name }) => name === itemName));
  if (kind.hasFixedEntries || isEveryItemKnown) return knownSoldItems;
  return fetchSoldItems().catch(async (error: unknown) => {
    await logErrorToDiscord("magic garden item data", error);
    return knownSoldItems;
  });
}

async function openList(client: Client<true>, channelId: string, kind: ReminderListKind, defaultItemNames: readonly string[]): Promise<LoadedList> {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || channel.isDMBased()) throw new Error(`Reminder channel ${channelId} is not a server text channel`);
  if (!channel.permissionsFor(client.user)?.has(REQUIRED_PERMISSIONS)) {
    throw new Error(`Missing permissions in reminder channel ${channelId}: View Channel, Send Messages, Embed Links and Read Message History are needed`);
  }

  const soldItems = kind.hasFixedEntries ? [] : await fetchSoldItems();
  const isListedByRarity = kind.listedRarities.length > 0;
  const startingItems: ReminderSubscribers = isListedByRarity
    ? listItemsByRarity(soldItems, kind.listedRarities)
    : new Map(defaultItemNames.map((itemName) => [itemName, []]));
  const emptyList = arrangeItems(kind, startingItems, soldItems);
  const existingMessage = await findListMessage(channel, client.user.id, kind.title);
  if (existingMessage) {
    const savedSubscribers = parseSubscribers(existingMessage.embeds[0]?.description ?? "");
    const keptSubscribers = kind.hasFixedEntries ? new Map([...emptyList, ...savedSubscribers]) : arrangeItems(kind, savedSubscribers, soldItems);
    const subscribers = isListedByRarity ? emptyList : keptSubscribers;
    return { channel, message: await existingMessage.edit(buildListMessage(kind, subscribers, soldItems)), subscribers, soldItems };
  }
  return { channel, message: await channel.send(buildListMessage(kind, emptyList, soldItems)), subscribers: emptyList, soldItems };
}

async function writeList(
  kind: ReminderListKind,
  { channel, message, subscribers, soldItems }: LoadedList,
  lastStockTimes: LastStockTimes,
): Promise<Message> {
  const listMessage = buildListMessage(kind, subscribers, soldItems, lastStockTimes);
  try {
    return await message.edit(listMessage);
  } catch (error) {
    const wasDeleted = error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
    if (!wasDeleted) throw error;
    return channel.send(listMessage);
  }
}

export function createReminderList(client: Client, channelId: string, kind: ReminderListKind, defaultItemNames: readonly string[]): ReminderList {
  let loadedList: LoadedList | null = null;
  let pendingUpdate: Promise<unknown> = Promise.resolve();
  let lastStockTimes: LastStockTimes = new Map();
  let stockTimesDueAtMs = 0;

  function update(applyChange: (subscribers: ReminderSubscribers) => ReminderSubscribers): Promise<ReminderSubscribers> {
    const saved = pendingUpdate.then(async () => {
      if (!loadedList) throw new Error("Reminder list is not loaded");
      const { subscribers: savedSubscribers } = loadedList;
      const changedSubscribers = applyChange(savedSubscribers);
      const soldItems = await refreshSoldItems(kind, loadedList.soldItems, [...changedSubscribers.keys()]);
      const subscribers = arrangeItems(kind, changedSubscribers, soldItems);
      const changedList = { ...loadedList, subscribers, soldItems };
      loadedList = { ...changedList, message: await writeList(kind, changedList, lastStockTimes) };
      if ([...subscribers.keys()].some((itemName) => !savedSubscribers.has(itemName))) stockTimesDueAtMs = 0;
      return subscribers;
    });
    pendingUpdate = saved.catch(() => null);
    return saved;
  }

  async function refreshStockTimes(): Promise<void> {
    if (kind.hasFixedEntries || !loadedList || Date.now() < stockTimesDueAtMs) return;
    stockTimesDueAtMs = Date.now() + STOCK_TIMES_REFRESH_INTERVAL_MS;
    const isListedByRarity = kind.listedRarities.length > 0;
    const soldItems = isListedByRarity ? await fetchSoldItems() : loadedList.soldItems;
    const listedItems = isListedByRarity ? listItemsByRarity(soldItems, kind.listedRarities) : loadedList.subscribers;
    lastStockTimes = await fetchLastStockTimes(soldItems.filter(({ name }) => listedItems.has(name)));
    if (isListedByRarity) {
      await pendingUpdate;
      loadedList = { ...loadedList, soldItems, subscribers: arrangeItems(kind, listedItems, soldItems) };
    }
    const { message, subscribers } = loadedList;
    const isUpToDate = message.embeds[0]?.description === buildListDescription(kind, subscribers, soldItems, lastStockTimes);
    if (!isUpToDate) await update((currentSubscribers) => currentSubscribers);
  }

  async function restoreDeletedList(deletedMessageIds: readonly string[]): Promise<void> {
    if (!loadedList || !deletedMessageIds.includes(loadedList.message.id)) return;
    await update((subscribers) => subscribers).catch((error: unknown) => logErrorToDiscord("magic garden reminder list", error));
  }

  client.on("messageDelete", ({ id }) => void restoreDeletedList([id]));
  client.on("messageDeleteBulk", (messages) => void restoreDeletedList([...messages.keys()]));

  return {
    kind,
    load: async () => {
      if (loadedList || !client.isReady()) return;
      loadedList = await openList(client, channelId, kind, defaultItemNames);
    },
    getSubscribers: () => loadedList?.subscribers ?? null,
    update,
    refreshStockTimes,
  };
}
