import { DiscordAPIError, PermissionFlagsBits, RESTJSONErrorCodes, type Client, type GuildTextBasedChannel, type Message } from "discord.js";
import { logErrorToDiscord } from "../utils/errorLogger";
import { buildListMessage, type ReminderListKind } from "./reminderMessages";
import { parseSubscribers, type ReminderSubscribers } from "./reminders";

const MESSAGES_PER_PAGE = 100;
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
}

export interface ReminderList {
  kind: ReminderListKind;
  load: () => Promise<void>;
  getSubscribers: () => ReminderSubscribers | null;
  update: (applyChange: (subscribers: ReminderSubscribers) => ReminderSubscribers) => Promise<ReminderSubscribers>;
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

async function openList(client: Client<true>, channelId: string, kind: ReminderListKind, defaultItemNames: readonly string[]): Promise<LoadedList> {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || channel.isDMBased()) throw new Error(`Reminder channel ${channelId} is not a server text channel`);
  if (!channel.permissionsFor(client.user)?.has(REQUIRED_PERMISSIONS)) {
    throw new Error(`Missing permissions in reminder channel ${channelId}: View Channel, Send Messages, Embed Links and Read Message History are needed`);
  }

  const emptyList: ReminderSubscribers = new Map(defaultItemNames.map((itemName) => [itemName, []]));
  const existingMessage = await findListMessage(channel, client.user.id, kind.title);
  if (existingMessage) {
    const savedSubscribers = parseSubscribers(existingMessage.embeds[0]?.description ?? "");
    const subscribers = kind.hasFixedEntries ? new Map([...emptyList, ...savedSubscribers]) : savedSubscribers;
    return { channel, message: await existingMessage.edit(buildListMessage(kind, subscribers)), subscribers };
  }
  return { channel, message: await channel.send(buildListMessage(kind, emptyList)), subscribers: emptyList };
}

async function writeList(kind: ReminderListKind, { channel, message }: LoadedList, subscribers: ReminderSubscribers): Promise<Message> {
  const listMessage = buildListMessage(kind, subscribers);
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

  function update(applyChange: (subscribers: ReminderSubscribers) => ReminderSubscribers): Promise<ReminderSubscribers> {
    const saved = pendingUpdate.then(async () => {
      if (!loadedList) throw new Error("Reminder list is not loaded");
      const subscribers = applyChange(loadedList.subscribers);
      loadedList = { ...loadedList, message: await writeList(kind, loadedList, subscribers), subscribers };
      return subscribers;
    });
    pendingUpdate = saved.catch(() => null);
    return saved;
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
  };
}
