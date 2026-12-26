import {
  MessageFlags,
  roleMention,
  userMention,
  type BaseInteraction,
  type BaseMessageOptions,
  type ButtonInteraction,
  type Client,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type UserSelectMenuInteraction,
} from "discord.js";
import { CONFIG, MAGIC_GARDEN } from "../config";
import { logErrorToDiscord } from "../utils/errorLogger";
import { fetchSoldItems } from "./client";
import type { ReminderList } from "./reminderList";
import { CONTROLS, ITEM_NAME_FIELD_ID, ReminderListFullError, buildAddItemForm, buildItemMenu, buildRemoveItemMenu } from "./reminderMessages";
import { addItem, findMatchingItemNames, removeItems, setUserItems } from "./reminders";

const MAX_SUGGESTIONS = 10;
const EDITORS_ONLY = `Only ${userMention(CONFIG.DEVELOPER_ID)} and people with ${roleMention(MAGIC_GARDEN.MAGIC_GARDEN_ROLE_ID)} can do that.`;
const LIST_FULL = "The list is full. Remove an item first.";
const SAVE_FAILED = "Could not save that. Please try again.";

function canManageList(interaction: BaseInteraction): boolean {
  if (interaction.user.id === CONFIG.DEVELOPER_ID) return true;
  return interaction.inCachedGuild() && interaction.member.roles.cache.has(MAGIC_GARDEN.MAGIC_GARDEN_ROLE_ID);
}

function replyPrivately(interaction: ButtonInteraction | UserSelectMenuInteraction, content: string): Promise<unknown> {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function openControl(interaction: ButtonInteraction | UserSelectMenuInteraction, { kind, getSubscribers }: ReminderList): Promise<void> {
  const subscribers = getSubscribers();
  const control = interaction.customId.slice(kind.idPrefix.length);
  const person = interaction.isUserSelectMenu() ? interaction.users.first() : interaction.user;
  const isForSelf = interaction.isUserSelectMenu() ? person?.id === interaction.user.id : control === CONTROLS.OWN_REMINDERS;

  if (!isForSelf && !canManageList(interaction)) {
    await replyPrivately(interaction, EDITORS_ONLY);
  } else if (!subscribers) {
    await replyPrivately(interaction, "The reminder list is still loading. Try again in a minute.");
  } else if (control === CONTROLS.ADD_ITEM) {
    await interaction.showModal(buildAddItemForm(kind));
  } else if (!subscribers.size) {
    await replyPrivately(interaction, "The list has no items yet.");
  } else if (control === CONTROLS.REMOVE_ITEM) {
    await interaction.reply({ ...buildRemoveItemMenu(kind, subscribers), flags: MessageFlags.Ephemeral });
  } else if (!person || person.bot) {
    await replyPrivately(interaction, "Pick a person, not a bot.");
  } else {
    await interaction.reply({ ...buildItemMenu(kind, subscribers, person.id), flags: MessageFlags.Ephemeral });
  }
}

async function saveMenuChoice(interaction: StringSelectMenuInteraction, reminderList: ReminderList): Promise<BaseMessageOptions> {
  const chosenItemNames = interaction.values;
  const control = interaction.customId.slice(reminderList.kind.idPrefix.length);
  if (control.startsWith(CONTROLS.REMOVE_MENU_PREFIX)) {
    if (!canManageList(interaction)) return { content: EDITORS_ONLY };
    await reminderList.update((subscribers) => removeItems(subscribers, chosenItemNames));
    return { content: `Removed ${chosenItemNames.join(", ")}.` };
  }

  const [userId = ""] = control.slice(CONTROLS.ITEM_MENU_PREFIX.length).split(":");
  if (userId !== interaction.user.id && !canManageList(interaction)) return { content: EDITORS_ONLY };
  const changedItemNames = interaction.component.options
    .filter(({ value, default: wasTicked = false }) => wasTicked !== chosenItemNames.includes(value))
    .map(({ value }) => value);
  const subscribers = await reminderList.update((current) => setUserItems(current, userId, changedItemNames, chosenItemNames));
  const savedItemNames = [...subscribers].filter(([, userIds]) => userIds.includes(userId)).map(([itemName]) => itemName);
  const content = savedItemNames.length ? `Reminders for ${userMention(userId)}: ${savedItemNames.join(", ")}.` : `No reminders for ${userMention(userId)}.`;
  return { ...buildItemMenu(reminderList.kind, subscribers, userId), content };
}

async function saveNewItem(interaction: ModalSubmitInteraction, reminderList: ReminderList): Promise<string> {
  if (!canManageList(interaction)) return EDITORS_ONLY;
  const soldItemNames = (await fetchSoldItems()).map(({ name }) => name);
  const matches = findMatchingItemNames(soldItemNames, interaction.fields.getTextInputValue(ITEM_NAME_FIELD_ID));
  const [itemName] = matches;
  if (!itemName) return "No item sold in the game has that name.";
  if (matches.length > 1) return `Which one? Type the full name: ${matches.slice(0, MAX_SUGGESTIONS).join(", ")}.`;

  if (reminderList.getSubscribers()?.has(itemName)) return `${itemName} is already on the list.`;
  await reminderList.update((subscribers) => addItem(subscribers, itemName));
  return `Added ${itemName}.`;
}

async function handleControl(interaction: Interaction, reminderList: ReminderList): Promise<void> {
  if (interaction.isButton() || interaction.isUserSelectMenu()) {
    await openControl(interaction, reminderList);
    return;
  }
  if (!interaction.isStringSelectMenu() && !interaction.isModalSubmit()) return;

  await (interaction.isModalSubmit() ? interaction.deferReply({ flags: MessageFlags.Ephemeral }) : interaction.deferUpdate());
  try {
    const reply = interaction.isModalSubmit() ? { content: await saveNewItem(interaction, reminderList) } : await saveMenuChoice(interaction, reminderList);
    await interaction.editReply({ components: [], allowedMentions: { parse: [] }, ...reply });
  } catch (error) {
    if (error instanceof ReminderListFullError) {
      await interaction.editReply({ content: LIST_FULL, components: [] });
      return;
    }
    await interaction.editReply({ content: SAVE_FAILED, components: [] });
    throw error;
  }
}

export function startReminderControls(client: Client, reminderList: ReminderList): void {
  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isMessageComponent() && !interaction.isModalSubmit()) return;
    if (!interaction.customId.startsWith(reminderList.kind.idPrefix)) return;
    await handleControl(interaction, reminderList).catch((error: unknown) => logErrorToDiscord("magic garden reminders", error));
  });
}
