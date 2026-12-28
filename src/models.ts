/** Plain data shapes shared by adapters, agents, storage and the dashboard. */

/** Who pays this price: anyone, or only the holder of a card of Ozon Bank or a partner bank. */
export type PriceFor = "all" | "card";

export interface ProductSnapshot {
  externalId: string;
  title: string;
  url: string;
  /** Rubles. null: not for sale now, or the marketplace did not answer (then `available` is null too). */
  price: number | null;
  priceFor?: PriceFor;
  /** The price of the cheapest size; the others cost more. */
  priceFrom?: boolean;
  /** "Was" price shown crossed out, only when higher than price. null: there is none, undefined: not read. */
  compareAt?: number | null;
  /** null: the marketplace did not say. */
  available: boolean | null;
  /** Why it cannot be bought: sold_out, not_delivered, not_for_sale, unavailable. */
  availability?: string;
  image?: string | null;
  vendor?: string | null;
}

export type StoreKind = "competitor" | "own";

export interface Store {
  id: number;
  name: string;
  url: string;
  platform: string;
  kind: StoreKind;
  /** How many products to read on each check: this is what credits are spent on. */
  limit: number;
  /** Did the last check read the whole store? Without that an unseen product is not "new". */
  listComplete?: boolean;
  addedAt: string;
  lastChecked?: string | null;
  lastError?: string | null;
}

export interface Product extends ProductSnapshot {
  id: number;
  storeId: number;
  /** `price` and `compareAt` of a product that is not on sale are the last known ones. */
  available: boolean;
  firstSeen: string;
  lastSeen: string;
  removed: boolean;
}

export interface PricePoint {
  ts: string;
  price: number | null;
  priceFor?: PriceFor;
  compareAt?: number | null;
  available: boolean;
}

export type Severity = "info" | "good" | "warn" | "bad";
/** outdated: a price cut that no longer holds. The program sets it and takes it back, the seller sets the others. */
export type EventStatus = "new" | "done" | "dismissed" | "outdated";

export const EVENT_TYPES = {
  price_drop: "Цена ниже",
  price_rise: "Цена выше",
  out_of_stock: "Закончился",
  back_in_stock: "Снова есть",
  new_product: "Новый товар",
  removed: "Карточки нет",
  fake_discount: "Скидка на бумаге",
  opportunity: "Идея",
  brief: "Сводка",
} as const;

export type EventType = keyof typeof EVENT_TYPES;

export interface ScoutEvent {
  id: number;
  ts: string;
  type: EventType;
  severity: Severity;
  title: string;
  storeId?: number | null;
  productId?: number | null;
  detail: Record<string, unknown>;
  status: EventStatus;
}

export interface Run {
  id: number;
  ts: string;
  agent: string;
  decision: string;
  summary: string;
  ok: boolean;
}
