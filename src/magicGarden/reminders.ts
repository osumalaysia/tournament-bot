import { userMention } from "discord.js";
import { formatRelativeTime, rankRarity } from "./embeds";
import type { LastStockTimes, SoldItem } from "./types";

const NOBODY_TEXT = "Nobody yet";
const SHOP_NAMES_IN_ORDER = ["Seed", "Egg", "Tool", "Decor", "Dawn", "Amber", "Snow", "Thunder", "Rain", "Spooky"];
const ITEM_LINE_PATTERN = /^\*\*(.+?)\*\*(?: (.*))?$/;
const USER_MENTION_PATTERN = /<@!?(\d+)>/g;

export type ReminderSubscribers = ReadonlyMap<string, readonly string[]>;

function formatPeople(userIds: readonly string[]): string {
  return userIds.map((userId) => userMention(userId)).join(" ") || NOBODY_TEXT;
}

export function formatSubscribers(subscribers: ReminderSubscribers): string {
  return [...subscribers]
    .map(([itemName, userIds]) => `**${itemName}** ${formatPeople(userIds)}`)
    .join("\n");
}

function rankShop(shopName: string): number {
  const rank = SHOP_NAMES_IN_ORDER.indexOf(shopName);
  return rank === -1 ? SHOP_NAMES_IN_ORDER.length : rank;
}

function findSoldItem(soldItems: readonly SoldItem[], itemName: string): SoldItem {
  return soldItems.find(({ name }) => name === itemName) ?? { itemId: itemName, name: itemName, shopName: "Other", rarity: "Other" };
}

export function sortItemsByShop(subscribers: ReminderSubscribers, soldItems: readonly SoldItem[]): ReminderSubscribers {
  const sortedItems = [...subscribers.keys()]
    .map((itemName) => findSoldItem(soldItems, itemName))
    .sort((first, second) =>
      rankShop(first.shopName) - rankShop(second.shopName) || rankRarity(first.rarity) - rankRarity(second.rarity) || first.name.localeCompare(second.name));
  return new Map(sortedItems.map(({ name }) => [name, subscribers.get(name) ?? []]));
}

export function listItemsByRarity(soldItems: readonly SoldItem[], rarities: readonly string[]): ReminderSubscribers {
  return new Map(soldItems.filter(({ rarity }) => rarities.includes(rarity)).map(({ name }) => [name, []]));
}

export function formatItemsByShop(
  subscribers: ReminderSubscribers,
  soldItems: readonly SoldItem[],
  shouldShowPeople: boolean,
  lastStockTimes: LastStockTimes,
): string {
  const itemLinesByShop = new Map<string, string[]>();
  for (const [itemName, userIds] of subscribers) {
    const { shopName, rarity } = findSoldItem(soldItems, itemName);
    const peopleText = shouldShowPeople ? `: ${formatPeople(userIds)}` : "";
    const lastStockTimeMs = lastStockTimes.get(itemName);
    const stockTimeText = lastStockTimeMs === undefined ? "" : ` - ${formatRelativeTime(lastStockTimeMs)}`;
    itemLinesByShop.set(shopName, [...(itemLinesByShop.get(shopName) ?? []), `**${itemName}** - ${rarity}${stockTimeText}${peopleText}`]);
  }
  return [...itemLinesByShop].map(([shopName, itemLines]) => [`__${shopName} shop__`, ...itemLines].join("\n")).join("\n\n");
}

export function parseSubscribers(listText: string): ReminderSubscribers {
  const entries = listText.split("\n").flatMap((line): [string, string[]][] => {
    const [, itemName, peopleText = ""] = line.match(ITEM_LINE_PATTERN) ?? [];
    if (!itemName) return [];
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
