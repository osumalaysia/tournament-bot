import { EmbedBuilder, TimestampStyles, time, type APIEmbedField } from "discord.js";
import { MAGIC_GARDEN } from "../config";
import type { RareSeed, SeedCatalog, SeedDetails, Shop, ShopItem, WeatherDetails } from "./types";

const AUTHOR_NAME = "Magic Garden";
const RESTOCK_COLOR = 0x4caf50;
const RARE_SEED_COLOR = 0xf1c40f;
const WEATHER_COLOR = 0x9c59d1;
const UNKNOWN_RARITY = "Other";
const RARITIES_RAREST_FIRST = ["Celestial", "Divine", "Mythic", "Legendary", "Rare", "Uncommon", "Common"];

interface StockedSeed {
  seed: ShopItem;
  details: SeedDetails | undefined;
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

function compareRarestThenPriciest(first: StockedSeed, second: StockedSeed): number {
  const rarityDifference = rankRarity(first.details?.rarity ?? UNKNOWN_RARITY) - rankRarity(second.details?.rarity ?? UNKNOWN_RARITY);
  return rarityDifference || (second.details?.priceInCoins ?? 0) - (first.details?.priceInCoins ?? 0);
}

function buildRarityFields(sortedSeeds: StockedSeed[]): APIEmbedField[] {
  return [...RARITIES_RAREST_FIRST, UNKNOWN_RARITY].flatMap((rarity, rarityRank) => {
    const seedLines = sortedSeeds
      .filter((stocked) => rankRarity(stocked.details?.rarity ?? UNKNOWN_RARITY) === rarityRank)
      .map((stocked) => `${stocked.seed.displayName} **x${stocked.seed.stock}**`);
    return seedLines.length ? [{ name: rarity, value: seedLines.join("\n"), inline: true }] : [];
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

function buildStockEmbed(shop: Shop, seedCatalog: SeedCatalog, style: StockEmbedStyle): EmbedBuilder {
  const sortedSeeds = shop.items
    .filter((seed) => seed.stock > 0)
    .map((seed) => ({ seed, details: seedCatalog.get(seed.name) }))
    .sort(compareRarestThenPriciest);
  const embed = buildBaseEmbed(style.color, style.title)
    .setThumbnail(sortedSeeds[0]?.details?.spriteUrl ?? null)
    .setFooter({ text: "Stock at restock time" })
    .addFields(buildRarityFields(sortedSeeds));

  if (!sortedSeeds.length) return embed.setDescription("Nothing in stock");
  if (shop.nextRestockAtMs === null) return embed;
  return embed.setDescription(`${style.timeLabel} ${formatRelativeTime(shop.nextRestockAtMs)}`);
}

export function buildShopRestockEmbed(shop: Shop, seedCatalog: SeedCatalog): EmbedBuilder {
  return buildStockEmbed(shop, seedCatalog, { color: RESTOCK_COLOR, title: "Seed shop restocked", timeLabel: "Next restock" });
}

export function buildShopOpeningEmbed(shop: Shop, shopName: string, seedCatalog: SeedCatalog): EmbedBuilder {
  return buildStockEmbed(shop, seedCatalog, { color: WEATHER_COLOR, title: `${capitalize(shopName)} shop is open`, timeLabel: "Closes" });
}

export function buildRareSeedEmbed(rareSeed: RareSeed, shopName: string, nextRestockAtMs: number | null): EmbedBuilder {
  const { seed, details } = rareSeed;
  const embed = buildBaseEmbed(RARE_SEED_COLOR, `${seed.displayName} is in stock`)
    .setThumbnail(details.spriteUrl)
    .setFooter({ text: `${capitalize(shopName)} shop` })
    .addFields(
      { name: "Rarity", value: details.rarity, inline: true },
      { name: "Stock", value: String(seed.stock), inline: true },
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
