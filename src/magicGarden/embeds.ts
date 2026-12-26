import { EmbedBuilder, TimestampStyles, time, type APIEmbedField } from "discord.js";
import { MAGIC_GARDEN } from "../config";
import type { RareItem, ItemCatalog, ItemDetails, OpenShop, Shop, ShopItem, WeatherDetails } from "./types";

const AUTHOR_NAME = "Magic Garden";
const RARE_ITEM_COLOR = 0xf1c40f;
const WEATHER_COLOR = 0x9c59d1;
const UNKNOWN_RARITY = "Other";
const RARITIES_RAREST_FIRST = ["Celestial", "Divine", "Mythic", "Legendary", "Rare", "Uncommon", "Common"];

interface StockedItem {
  shopItem: ShopItem;
  details: ItemDetails | undefined;
}

export function formatRelativeTime(timestampMs: number): string {
  return time(Math.floor(timestampMs / 1000), TimestampStyles.RelativeTime);
}

function buildBaseEmbed(color: number, title: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: AUTHOR_NAME })
    .setTitle(title)
    .setURL(MAGIC_GARDEN.GAME_URL);
}

export function rankRarity(rarity: string): number {
  const rank = RARITIES_RAREST_FIRST.indexOf(rarity);
  return rank === -1 ? RARITIES_RAREST_FIRST.length : rank;
}

function compareRarestThenPriciest(first: StockedItem, second: StockedItem): number {
  const rarityDifference = rankRarity(first.details?.rarity ?? UNKNOWN_RARITY) - rankRarity(second.details?.rarity ?? UNKNOWN_RARITY);
  return rarityDifference || (second.details?.priceInCoins ?? 0) - (first.details?.priceInCoins ?? 0);
}

function buildRarityFields(sortedItems: StockedItem[]): APIEmbedField[] {
  return [...RARITIES_RAREST_FIRST, UNKNOWN_RARITY].flatMap((rarity, rarityRank) => {
    const itemLines = sortedItems
      .filter((stocked) => rankRarity(stocked.details?.rarity ?? UNKNOWN_RARITY) === rarityRank)
      .map((stocked) => `${stocked.shopItem.displayName} **x${stocked.shopItem.stock}**`);
    return itemLines.length ? [{ name: rarity, value: itemLines.join("\n"), inline: true }] : [];
  });
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sortStockedItems(shop: Shop, itemCatalog: ItemCatalog): StockedItem[] {
  return shop.items
    .filter((shopItem) => shopItem.stock > 0)
    .map((shopItem) => ({ shopItem, details: itemCatalog.get(shopItem.name) }))
    .sort(compareRarestThenPriciest);
}

function formatShopStock({ name, shop, itemCatalog }: OpenShop): string {
  const rarityLines = buildRarityFields(sortStockedItems(shop, itemCatalog)).map((field) => `${field.name}: ${field.value.replaceAll("\n", ", ")}`);
  return [`**${capitalize(name)} shop**`, ...(rarityLines.length ? rarityLines : ["Nothing in stock"])].join("\n");
}

export function buildShopOpeningEmbed({ name, shop, itemCatalog }: OpenShop): EmbedBuilder {
  const sortedItems = sortStockedItems(shop, itemCatalog);
  const embed = buildBaseEmbed(WEATHER_COLOR, `${capitalize(name)} shop is open`)
    .setThumbnail(sortedItems[0]?.details?.spriteUrl ?? null)
    .addFields(buildRarityFields(sortedItems));

  if (!sortedItems.length) return embed.setDescription("Nothing in stock");
  if (shop.nextRestockAtMs === null) return embed;
  return embed.setDescription(`Closes ${formatRelativeTime(shop.nextRestockAtMs)}`);
}

export function buildRareItemEmbed(rareItem: RareItem, nextRestockAtMs: number | null, previousStockTimeMs: number | null): EmbedBuilder {
  const { shopItem, details } = rareItem;
  const embed = buildBaseEmbed(RARE_ITEM_COLOR, `${shopItem.displayName} is in stock`)
    .setThumbnail(details.spriteUrl)
    .addFields(
      { name: "Rarity", value: details.rarity, inline: true },
      { name: "Stock", value: String(shopItem.stock), inline: true },
    );

  if (details.priceInCoins !== null) {
    embed.addFields({ name: "Price", value: `${details.priceInCoins.toLocaleString("en-US")} coins`, inline: true });
  }
  if (previousStockTimeMs !== null) {
    embed.addFields({ name: "Last in stock", value: formatRelativeTime(previousStockTimeMs), inline: true });
  }

  if (nextRestockAtMs === null) return embed;
  return embed.setDescription(`Buy it before the shop restocks ${formatRelativeTime(nextRestockAtMs)}`);
}

export function buildWeatherEmbed(weather: string, details: WeatherDetails, openShop: OpenShop | null): EmbedBuilder {
  const embed = buildBaseEmbed(WEATHER_COLOR, `${weather} has started`).setThumbnail(details.spriteUrl);
  const mutationText = details.mutation === null ? [] : [`Crops can turn ${details.mutation.name} while it lasts.`];
  const descriptionParts = [...mutationText, ...(openShop ? [formatShopStock(openShop)] : [])];
  if (descriptionParts.length) embed.setDescription(descriptionParts.join("\n\n"));

  if (details.mutation !== null) {
    embed.addFields({ name: "Mutation", value: details.mutation.name, inline: true });
    if (details.mutation.valueMultiplier !== null) {
      embed.addFields({ name: "Crop value", value: `x${details.mutation.valueMultiplier}`, inline: true });
    }
  }
  if (details.endsAtMs !== null) {
    embed.addFields({ name: "Ends", value: formatRelativeTime(details.endsAtMs), inline: true });
  }
  return embed;
}
