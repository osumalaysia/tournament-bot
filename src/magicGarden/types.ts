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

export interface OpenShop {
  name: string;
  shop: Shop;
  itemCatalog: ItemCatalog;
}

export interface LiveSnapshot {
  weather: string | null;
  shops: Record<string, Shop>;
}

export interface ItemDetails {
  rarity: string;
  priceInCoins: number | null;
  spriteUrl: string | null;
}

export interface SoldItem {
  name: string;
  shopName: string;
  rarity: string;
}

export type ItemCatalog = ReadonlyMap<string, ItemDetails>;

export interface Mutation {
  name: string;
  valueMultiplier: number | null;
}

export interface WeatherDetails {
  mutation: Mutation | null;
  endsAtMs: number | null;
  spriteUrl: string | null;
}

export interface RareItem {
  shopItem: ShopItem;
  details: ItemDetails;
}
