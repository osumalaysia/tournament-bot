import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  roleMention,
  userMention,
  type BaseMessageOptions,
} from "discord.js";
import { MAGIC_GARDEN } from "../config";
import { formatItemsByShop, formatSubscribers, type ReminderSubscribers } from "./reminders";
import type { LastStockTimes, SoldItem } from "./types";

export interface ReminderListKind {
  title: string;
  intro: string;
  menuPlaceholder: string;
  idPrefix: string;
  hasFixedEntries: boolean;
  hasPeople: boolean;
  listedRarities: readonly string[];
}

export const ITEM_LIST: ReminderListKind = {
  title: "Magic Garden reminders",
  intro: "Pick items to get pinged when they are in stock. Times show when each item was last in stock.",
  menuPlaceholder: "Choose items",
  idPrefix: "garden-reminders:",
  hasFixedEntries: false,
  hasPeople: true,
  listedRarities: [],
};
export const WEATHER_LIST: ReminderListKind = {
  title: "Magic Garden weather reminders",
  intro: "Pick weather to get pinged when it starts.",
  menuPlaceholder: "Choose weather",
  idPrefix: "garden-weather:",
  hasFixedEntries: true,
  hasPeople: true,
  listedRarities: [],
};
export const ROLE_PING_LIST: ReminderListKind = {
  title: "Magic Garden role pings",
  intro: `Everything here pings ${roleMention(MAGIC_GARDEN.RARE_ITEM_ROLE_ID)} when it is in stock. Times show when each item was last in stock.`,
  menuPlaceholder: "Choose items",
  idPrefix: "garden-role-pings:",
  hasFixedEntries: false,
  hasPeople: false,
  listedRarities: [],
};
export const RARE_ITEM_LIST: ReminderListKind = {
  title: "Magic Garden rare items",
  intro: "Every Celestial, Divine and Mythic item. Times show when each item was last in stock.",
  menuPlaceholder: "Choose items",
  idPrefix: "garden-rare-items:",
  hasFixedEntries: false,
  hasPeople: false,
  listedRarities: MAGIC_GARDEN.LISTED_RARITIES,
};
export const ITEM_NAME_FIELD_ID = "item-name";
export const CONTROLS = {
  OWN_REMINDERS: "own",
  ADD_ITEM: "add",
  REMOVE_ITEM: "remove",
  PERSON_MENU: "person",
  ADD_ITEM_FORM: "add-form",
  REMOVE_MENU_PREFIX: "remove-menu:",
  ITEM_MENU_PREFIX: "items:",
} as const;

const LIST_COLOR = 0x9c59d1;
const MAX_DESCRIPTION_LENGTH = 4096;
const MAX_OPTIONS_PER_MENU = 25;
const MAX_MENUS_PER_MESSAGE = 5;

export class ReminderListFullError extends Error {}

function buildMenuRows(
  subscribers: ReminderSubscribers,
  buildMenu: (menuIndex: number) => StringSelectMenuBuilder,
  isTicked: (userIds: readonly string[]) => boolean,
): ActionRowBuilder<StringSelectMenuBuilder>[] {
  const options = [...subscribers].map(([itemName, userIds]) => ({ label: itemName, value: itemName, default: isTicked(userIds) }));
  return Array.from({ length: Math.ceil(options.length / MAX_OPTIONS_PER_MENU) }, (_, menuIndex) => {
    const menuOptions = options.slice(menuIndex * MAX_OPTIONS_PER_MENU, (menuIndex + 1) * MAX_OPTIONS_PER_MENU);
    const menu = buildMenu(menuIndex).setMaxValues(menuOptions.length).addOptions(menuOptions);
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  });
}

export function buildListDescription(
  kind: ReminderListKind,
  subscribers: ReminderSubscribers,
  soldItems: readonly SoldItem[],
  lastStockTimes: LastStockTimes,
): string {
  const buildText = (shownStockTimes: LastStockTimes): string =>
    `${kind.intro}\n\n${kind.hasFixedEntries ? formatSubscribers(subscribers) : formatItemsByShop(subscribers, soldItems, kind.hasPeople, shownStockTimes)}`;
  const textWithTimes = buildText(lastStockTimes);
  return textWithTimes.length > MAX_DESCRIPTION_LENGTH ? buildText(new Map()) : textWithTimes;
}

export function buildListMessage(
  kind: ReminderListKind,
  subscribers: ReminderSubscribers,
  soldItems: readonly SoldItem[],
  lastStockTimes: LastStockTimes = new Map(),
): BaseMessageOptions {
  const hasControls = kind.listedRarities.length === 0;
  if (hasControls && subscribers.size > MAX_OPTIONS_PER_MENU * MAX_MENUS_PER_MESSAGE) throw new ReminderListFullError("Reminder list has more items than its menus can show");
  const description = buildListDescription(kind, subscribers, soldItems, lastStockTimes);
  if (description.length > MAX_DESCRIPTION_LENGTH) throw new ReminderListFullError("Reminder list text is over the Discord limit");
  const embed = new EmbedBuilder()
    .setColor(LIST_COLOR)
    .setTitle(kind.title)
    .setDescription(description);
  if (!hasControls) return { embeds: [embed], components: [] };
  const ownRemindersButton = new ButtonBuilder().setCustomId(`${kind.idPrefix}${CONTROLS.OWN_REMINDERS}`).setLabel("My reminders").setStyle(ButtonStyle.Primary);
  const editButtons = [
    new ButtonBuilder().setCustomId(`${kind.idPrefix}${CONTROLS.ADD_ITEM}`).setLabel("Add item").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${kind.idPrefix}${CONTROLS.REMOVE_ITEM}`).setLabel("Remove item").setStyle(ButtonStyle.Secondary),
  ];
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(...(kind.hasPeople ? [ownRemindersButton] : []), ...(kind.hasFixedEntries ? [] : editButtons));
  const personMenu = new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
    new UserSelectMenuBuilder().setCustomId(`${kind.idPrefix}${CONTROLS.PERSON_MENU}`).setPlaceholder("Set reminders for someone else"),
  );
  return { embeds: [embed], components: kind.hasPeople ? [buttons, personMenu] : [buttons] };
}

export function buildItemMenu(kind: ReminderListKind, subscribers: ReminderSubscribers, userId: string): BaseMessageOptions {
  const buildMenu = (menuIndex: number): StringSelectMenuBuilder =>
    new StringSelectMenuBuilder()
      .setCustomId(`${kind.idPrefix}${CONTROLS.ITEM_MENU_PREFIX}${userId}:${menuIndex}`)
      .setPlaceholder(kind.menuPlaceholder)
      .setMinValues(0);
  return {
    content: `Tick what to remind ${userMention(userId)} about. Untick to stop.`,
    components: buildMenuRows(subscribers, buildMenu, (userIds) => userIds.includes(userId)),
    allowedMentions: { parse: [] },
  };
}

export function buildRemoveItemMenu(kind: ReminderListKind, subscribers: ReminderSubscribers): BaseMessageOptions {
  const buildMenu = (menuIndex: number): StringSelectMenuBuilder =>
    new StringSelectMenuBuilder().setCustomId(`${kind.idPrefix}${CONTROLS.REMOVE_MENU_PREFIX}${menuIndex}`).setPlaceholder("Choose items to remove");
  return {
    content: kind.hasPeople ? "Removing an item also removes everyone's reminders for it." : "Removed items stop pinging the role.",
    components: buildMenuRows(subscribers, buildMenu, () => false),
  };
}

export function buildAddItemForm(kind: ReminderListKind): ModalBuilder {
  const nameInput = new TextInputBuilder()
    .setCustomId(ITEM_NAME_FIELD_ID)
    .setLabel("Item name")
    .setPlaceholder("Sunflower")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(50);
  return new ModalBuilder()
    .setCustomId(`${kind.idPrefix}${CONTROLS.ADD_ITEM_FORM}`)
    .setTitle("Add item")
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}
