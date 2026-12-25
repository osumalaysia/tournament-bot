import { EmbedBuilder, TimestampStyles, time, type APIEmbedField } from "discord.js";
import { MAGIC_GARDEN } from "../config";
import type { RareItem, ItemCatalog, ItemDetails, Shop, ShopItem, WeatherDetails } from "./types";

const AUTHOR_NAME = "Magic Garden";
const RESTOCK_COLOR = 0x4caf50;
const RARE_ITEM_COLOR = 0xf1c40f;
const WEATHER_COLOR = 0x9c59d1;
const UNKNOWN_RARITY = "Other";
const RARITIES_RAREST_FIRST = ["Celestial", "Divine", "Mythic", "Legendary", "Rare", "Uncommon", "Common"];

interface StockedItem {
  shopItem: ShopItem;
  details: ItemDetails | undefined;
}

function formatRelativeTime(timestampMs: number): string {
  return time(Math.floor(timestampMs / 1000), TimestampStyles.RelativeTime);
}

function buildBaseEmbed(color: number, title: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: AUTHOR_NAME })
    .setTitle(title)
    .setURL(MAGIC_GARDEN.GAME_URL);
}

function rankRarity(rarity: string): number {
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

interface StockEmbedStyle {
  color: number;
  title: string;
  timeLabel: string;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function buildStockEmbed(shop: Shop, itemCatalog: ItemCatalog, style: StockEmbedStyle): EmbedBuilder {
  const sortedItems = shop.items
    .filter((shopItem) => shopItem.stock > 0)
    .map((shopItem) => ({ shopItem, details: itemCatalog.get(shopItem.name) }))
    .sort(compareRarestThenPriciest);
  const embed = buildBaseEmbed(style.color, style.title)
    .setThumbnail(sortedItems[0]?.details?.spriteUrl ?? null)
    .setFooter({ text: "Stock at restock time" })
    .addFields(buildRarityFields(sortedItems));

  if (!sortedItems.length) return embed.setDescription("Nothing in stock");
  if (shop.nextRestockAtMs === null) return embed;
  return embed.setDescription(`${style.timeLabel} ${formatRelativeTime(shop.nextRestockAtMs)}`);
}

export function buildShopRestockEmbed(shop: Shop, itemCatalog: ItemCatalog): EmbedBuilder {
  return buildStockEmbed(shop, itemCatalog, { color: RESTOCK_COLOR, title: "Seed shop restocked", timeLabel: "Next restock" });
}

export function buildShopOpeningEmbed(shop: Shop, shopName: string, itemCatalog: ItemCatalog): EmbedBuilder {
  return buildStockEmbed(shop, itemCatalog, { color: WEATHER_COLOR, title: `${capitalize(shopName)} shop is open`, timeLabel: "Closes" });
}

export function buildRareItemEmbed(rareItem: RareItem, shopName: string, nextRestockAtMs: number | null): EmbedBuilder {
  const { shopItem, details } = rareItem;
  const embed = buildBaseEmbed(RARE_ITEM_COLOR, `${shopItem.displayName} is in stock`)
    .setThumbnail(details.spriteUrl)
    .setFooter({ text: `${capitalize(shopName)} shop` })
    .addFields(
      { name: "Rarity", value: details.rarity, inline: true },
      { name: "Stock", value: String(shopItem.stock), inline: true },
      { name: "Price", value: `${details.priceInCoins.toLocaleString("en-US")} coins`, inline: true },
    );

  if (nextRestockAtMs === null) return embed;
  return embed.setDescription(`Buy it before the shop restocks ${formatRelativeTime(nextRestockAtMs)}`);
}

export function buildWeatherEmbed(weather: string, details: WeatherDetails): EmbedBuilder {
  const embed = buildBaseEmbed(WEATHER_COLOR, `${weather} has started`).setThumbnail(details.spriteUrl);

  if (details.mutation !== null) {
    embed
      .setDescription(`Crops can turn ${details.mutation} while it lasts.`)
      .addFields({ name: "Mutation", value: details.mutation, inline: true });
  }
  if (details.endsAtMs !== null) {
    embed
      .addFields({ name: "Ends", value: formatRelativeTime(details.endsAtMs), inline: true })
      .setFooter({ text: "End time is predicted" });
  }
  return embed;
}
