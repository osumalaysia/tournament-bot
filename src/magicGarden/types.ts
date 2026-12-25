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

export interface ItemDetails {
  rarity: string;
  priceInCoins: number;
  spriteUrl: string | null;
}

export type ItemCatalog = ReadonlyMap<string, ItemDetails>;

export interface WeatherDetails {
  mutation: string | null;
  endsAtMs: number | null;
  spriteUrl: string | null;
}

export interface RareItem {
  shopItem: ShopItem;
  details: ItemDetails;
}
