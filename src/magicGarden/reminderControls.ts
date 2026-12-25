import {
  MessageFlags,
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
import { CONFIG } from "../config";
import { logErrorToDiscord } from "../utils/errorLogger";
import { fetchSoldItemNames, fetchWeatherNames } from "./client";
import type { ReminderList } from "./reminderList";
import { CONTROL_IDS, ITEM_NAME_FIELD_ID, ReminderListFullError, buildAddItemForm, buildItemMenu, buildRemoveItemMenu } from "./reminderMessages";
import { addItem, findMatchingItemNames, removeItems, setUserItems, type ReminderSubscribers } from "./reminders";

const MAX_SUGGESTIONS = 10;
const OWNER_ONLY = `Only ${userMention(CONFIG.DEVELOPER_ID)} can do that.`;
const LIST_FULL = "The list is full. Remove an item first.";
const SAVE_FAILED = "Could not save that. Please try again.";

function canManageList({ user }: BaseInteraction): boolean {
  return user.id === CONFIG.DEVELOPER_ID;
}

function replyPrivately(interaction: ButtonInteraction | UserSelectMenuInteraction, content: string): Promise<unknown> {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function openControl(interaction: ButtonInteraction | UserSelectMenuInteraction, subscribers: ReminderSubscribers | null): Promise<void> {
  const person = interaction.isUserSelectMenu() ? interaction.users.first() : interaction.user;
  const isForSelf = interaction.isUserSelectMenu() ? person?.id === interaction.user.id : interaction.customId === CONTROL_IDS.OWN_REMINDERS;

  if (!isForSelf && !canManageList(interaction)) {
    await replyPrivately(interaction, OWNER_ONLY);
  } else if (!subscribers) {
    await replyPrivately(interaction, "The reminder list is still loading. Try again in a minute.");
  } else if (interaction.customId === CONTROL_IDS.ADD_ITEM) {
    await interaction.showModal(buildAddItemForm());
  } else if (!subscribers.size) {
    await replyPrivately(interaction, "The list has no items yet.");
  } else if (interaction.customId === CONTROL_IDS.REMOVE_ITEM) {
    await interaction.reply({ ...buildRemoveItemMenu(subscribers), flags: MessageFlags.Ephemeral });
  } else if (!person || person.bot) {
    await replyPrivately(interaction, "Pick a person, not a bot.");
  } else {
    await interaction.reply({ ...buildItemMenu(subscribers, person.id), flags: MessageFlags.Ephemeral });
  }
}

async function saveMenuChoice(interaction: StringSelectMenuInteraction, reminderList: ReminderList): Promise<BaseMessageOptions> {
  const chosenItemNames = interaction.values;
  if (interaction.customId.startsWith(CONTROL_IDS.REMOVE_MENU_PREFIX)) {
    if (!canManageList(interaction)) return { content: OWNER_ONLY };
    await reminderList.update((subscribers) => removeItems(subscribers, chosenItemNames));
    return { content: `Removed ${chosenItemNames.join(", ")}.` };
  }

  const [userId = ""] = interaction.customId.slice(CONTROL_IDS.ITEM_MENU_PREFIX.length).split(":");
  if (userId !== interaction.user.id && !canManageList(interaction)) return { content: OWNER_ONLY };
  const changedItemNames = interaction.component.options
    .filter(({ value, default: wasTicked = false }) => wasTicked !== chosenItemNames.includes(value))
    .map(({ value }) => value);
  const subscribers = await reminderList.update((current) => setUserItems(current, userId, changedItemNames, chosenItemNames));
  const savedItemNames = [...subscribers].filter(([, userIds]) => userIds.includes(userId)).map(([itemName]) => itemName);
  const content = savedItemNames.length ? `Reminders for ${userMention(userId)}: ${savedItemNames.join(", ")}.` : `No reminders for ${userMention(userId)}.`;
  return { ...buildItemMenu(subscribers, userId), content };
}

async function saveNewItem(interaction: ModalSubmitInteraction, reminderList: ReminderList): Promise<string> {
  if (!canManageList(interaction)) return OWNER_ONLY;
  const knownNames = (await Promise.all([fetchSoldItemNames(), fetchWeatherNames()])).flat();
  const matches = findMatchingItemNames(knownNames, interaction.fields.getTextInputValue(ITEM_NAME_FIELD_ID));
  const [itemName] = matches;
  if (!itemName) return "No item or weather in the game has that name.";
  if (matches.length > 1) return `Which one? Type the full name: ${matches.slice(0, MAX_SUGGESTIONS).join(", ")}.`;

  if (reminderList.getSubscribers()?.has(itemName)) return `${itemName} is already on the list.`;
  await reminderList.update((subscribers) => addItem(subscribers, itemName));
  return `Added ${itemName}.`;
}

async function handleControl(interaction: Interaction, reminderList: ReminderList): Promise<void> {
  if (interaction.isButton() || interaction.isUserSelectMenu()) {
    await openControl(interaction, reminderList.getSubscribers());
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
  const controlIds = Object.values(CONTROL_IDS);
  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isMessageComponent() && !interaction.isModalSubmit()) return;
    if (!controlIds.some((controlId) => interaction.customId.startsWith(controlId))) return;
    await handleControl(interaction, reminderList).catch((error: unknown) => logErrorToDiscord("magic garden reminders", error));
  });
}
