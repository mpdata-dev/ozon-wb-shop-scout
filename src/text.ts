/** Numbers and words as a Russian reader expects them. */
import type { ProductSnapshot } from "./models.js";

const RUBLES = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const NUMBER = new Intl.NumberFormat("ru-RU");
const PLURAL = new Intl.PluralRules("ru");

export const money = (n: number | null | undefined) => (n == null ? "—" : RUBLES.format(n));

export const byCard = (s: Pick<ProductSnapshot, "priceFor">) => (s.priceFor === "card" ? " по карте" : "");
export const priceText = (s: Pick<ProductSnapshot, "price" | "priceFrom">) => `${s.priceFrom ? "от " : ""}${money(s.price)}`;

/** "1 товар", "3 товара", "12 товаров". */
export function count(n: number, one: string, few: string, many: string): string {
  const form = PLURAL.select(n);
  return `${NUMBER.format(n)}\u00a0${form === "one" ? one : form === "many" ? many : few}`;
}

/** Marketplace titles run up to 200 characters; an event has to be read at a glance. */
export function short(title: string, max = 60): string {
  if (title.length <= max) return title;
  const cut = title.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).replace(/[\s,.;:-]+$/, "")}…`;
}

export function pctChange(oldV: number | null | undefined, newV: number | null | undefined): number | null {
  if (oldV == null || oldV === 0 || newV == null) return null;
  const n = ((newV - oldV) / oldV) * 100;
  return Math.round(n * 10 + Math.sign(n) * 1e-7) / 10;
}
