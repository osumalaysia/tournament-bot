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
  userMention,
  type BaseMessageOptions,
} from "discord.js";
import { formatSubscribers, type ReminderSubscribers } from "./reminders";

export const LIST_TITLE = "Magic Garden reminders";
export const ITEM_NAME_FIELD_ID = "item-name";
export const CONTROL_IDS = {
  OWN_REMINDERS: "garden-reminders:own",
  ADD_ITEM: "garden-reminders:add",
  REMOVE_ITEM: "garden-reminders:remove",
  PERSON_MENU: "garden-reminders:person",
  ADD_ITEM_FORM: "garden-reminders:add-form",
  REMOVE_MENU_PREFIX: "garden-reminders:remove-menu:",
  ITEM_MENU_PREFIX: "garden-reminders:items:",
} as const;

const LIST_INTRO = "Pick items or weather to get pinged when they show up.";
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

export function buildListMessage(subscribers: ReminderSubscribers): BaseMessageOptions {
  if (subscribers.size > MAX_OPTIONS_PER_MENU * MAX_MENUS_PER_MESSAGE) throw new ReminderListFullError("Reminder list has more items than its menus can show");
  const description = `${LIST_INTRO}\n\n${formatSubscribers(subscribers)}`;
  if (description.length > MAX_DESCRIPTION_LENGTH) throw new ReminderListFullError("Reminder list text is over the Discord limit");
  const embed = new EmbedBuilder()
    .setColor(LIST_COLOR)
    .setTitle(LIST_TITLE)
    .setDescription(description);
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(CONTROL_IDS.OWN_REMINDERS).setLabel("My reminders").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(CONTROL_IDS.ADD_ITEM).setLabel("Add item").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(CONTROL_IDS.REMOVE_ITEM).setLabel("Remove item").setStyle(ButtonStyle.Secondary),
  );
  const personMenu = new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
    new UserSelectMenuBuilder().setCustomId(CONTROL_IDS.PERSON_MENU).setPlaceholder("Set reminders for someone else"),
  );
  return { embeds: [embed], components: [buttons, personMenu] };
}

export function buildItemMenu(subscribers: ReminderSubscribers, userId: string): BaseMessageOptions {
  const buildMenu = (menuIndex: number): StringSelectMenuBuilder =>
    new StringSelectMenuBuilder()
      .setCustomId(`${CONTROL_IDS.ITEM_MENU_PREFIX}${userId}:${menuIndex}`)
      .setPlaceholder("Choose items")
      .setMinValues(0);
  return {
    content: `Tick what to remind ${userMention(userId)} about. Untick to stop.`,
    components: buildMenuRows(subscribers, buildMenu, (userIds) => userIds.includes(userId)),
    allowedMentions: { parse: [] },
  };
}

export function buildRemoveItemMenu(subscribers: ReminderSubscribers): BaseMessageOptions {
  const buildMenu = (menuIndex: number): StringSelectMenuBuilder =>
    new StringSelectMenuBuilder().setCustomId(`${CONTROL_IDS.REMOVE_MENU_PREFIX}${menuIndex}`).setPlaceholder("Choose items to remove");
  return {
    content: "Removing an item also removes everyone's reminders for it.",
    components: buildMenuRows(subscribers, buildMenu, () => false),
  };
}

export function buildAddItemForm(): ModalBuilder {
  const nameInput = new TextInputBuilder()
    .setCustomId(ITEM_NAME_FIELD_ID)
    .setLabel("Item or weather name")
    .setPlaceholder("Sunflower")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(50);
  return new ModalBuilder()
    .setCustomId(CONTROL_IDS.ADD_ITEM_FORM)
    .setTitle("Add item")
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}
