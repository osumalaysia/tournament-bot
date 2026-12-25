export interface ShopItem {
  name: string;
  displayName: string;
  itemType: string | null;
  stock: number;
}

export interface Shop {
  isOpen: boolean;
  nextRestockAtMs: number | null;
  items: ShopItem[];
}

export interface LiveSnapshot {
  weather: string | null;
  shops: Record<string, Shop>;
}

export interface SeedDetails {
  rarity: string;
  priceInCoins: number;
  spriteUrl: string | null;
}

export type SeedCatalog = ReadonlyMap<string, SeedDetails>;

export interface WeatherDetails {
  mutation: string | null;
  endsAtMs: number | null;
  spriteUrl: string | null;
}

export interface RareSeed {
  seed: ShopItem;
  details: SeedDetails;
}
