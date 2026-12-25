import { userMention } from "discord.js";

const NOBODY_TEXT = "Nobody yet";
const ITEM_LINE_PATTERN = /^\*\*(.+?)\*\* (.*)$/;
const USER_MENTION_PATTERN = /<@!?(\d+)>/g;

export type ReminderSubscribers = ReadonlyMap<string, readonly string[]>;

export function formatSubscribers(subscribers: ReminderSubscribers): string {
  return [...subscribers]
    .map(([itemName, userIds]) => `**${itemName}** ${userIds.map((userId) => userMention(userId)).join(" ") || NOBODY_TEXT}`)
    .join("\n");
}

export function parseSubscribers(listText: string): ReminderSubscribers {
  const entries = listText.split("\n").flatMap((line): [string, string[]][] => {
    const [, itemName, peopleText] = line.match(ITEM_LINE_PATTERN) ?? [];
    if (!itemName || !peopleText) return [];
    return [[itemName, [...peopleText.matchAll(USER_MENTION_PATTERN)].flatMap(([, userId]) => userId ?? [])]];
  });
  return new Map(entries);
}

export function setUserItems(
  subscribers: ReminderSubscribers,
  userId: string,
  changedItemNames: readonly string[],
  chosenItemNames: readonly string[],
): ReminderSubscribers {
  return new Map(
    [...subscribers].map(([itemName, userIds]) => {
      if (!changedItemNames.includes(itemName)) return [itemName, userIds];
      const otherUserIds = userIds.filter((subscriberId) => subscriberId !== userId);
      return [itemName, chosenItemNames.includes(itemName) ? [...otherUserIds, userId] : otherUserIds];
    }),
  );
}

export function addItem(subscribers: ReminderSubscribers, itemName: string): ReminderSubscribers {
  return new Map([...subscribers, [itemName, subscribers.get(itemName) ?? []]]);
}

export function removeItems(subscribers: ReminderSubscribers, itemNames: readonly string[]): ReminderSubscribers {
  return new Map([...subscribers].filter(([itemName]) => !itemNames.includes(itemName)));
}

export function findMatchingItemNames(knownItemNames: readonly string[], searchText: string): string[] {
  const search = searchText.trim().toLowerCase();
  if (!search) return [];
  const exactMatches = knownItemNames.filter((itemName) => itemName.toLowerCase() === search);
  if (exactMatches.length) return exactMatches;
  const prefixMatches = knownItemNames.filter((itemName) => itemName.toLowerCase().startsWith(`${search} `));
  return prefixMatches.length ? prefixMatches : knownItemNames.filter((itemName) => itemName.toLowerCase().includes(search));
}
