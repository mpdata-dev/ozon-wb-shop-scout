/**
 * 🕵️ Spy: watches competitor stores.
 *
 * Reads each competitor's products, compares them with the last snapshot and
 * reports what changed: new products, price moves, stock-outs, restocks,
 * removed products and "discounts" that are not real.
 */
import { byName, parseStoreLink } from "../adapters/index.js";
import { type Db, minutesAgo, now } from "../db.js";
import type { Product, ProductSnapshot, Store } from "../models.js";
import { byCard, count, money, pctChange, priceText, short } from "../text.js";
import type { AgentContext, AgentResult } from "./context.js";

/** A sell-out shorter than this is treated as a stock flicker, not news. */
export const FLICKER_HOURS = 6;

export interface DiffOptions {
  priceChangeThresholdPct: number;
  /** First scan of a store only records a baseline; no "new product" spam. */
  baseline: boolean;
  /** false: the last check did not read the whole store, so an unseen product may be an old one. */
  announceNew?: boolean;
  /** Ids the marketplace confirmed it no longer has. Without it every missing product counts as removed. */
  gone?: string[];
  ts?: string;
}

/**
 * Products that were on sale and are not in the fresh list.
 *
 * If most of a catalog vanished at once, the store (or its API) is having a bad moment:
 * don't report hundreds of "removed" products, just keep the old ones until next time.
 */
export function findMissing(db: Db, storeId: number, snaps: ProductSnapshot[]): { missing: Product[]; looksBroken: boolean } {
  const seen = new Set(snaps.map((s) => s.externalId));
  const onSale = db.products(storeId).filter((p) => p.available);
  const missing = onSale.filter((p) => !seen.has(p.externalId));
  return { missing, looksBroken: onSale.length >= 20 && missing.length > onSale.length * 0.5 };
}

function cannotBuyTitle(store: string, title: string, availability?: string): string {
  switch (availability) {
    case "not_delivered":
      return `${store} не доставляет в Москву «${title}»`;
    case "not_for_sale":
      return `${store} снял с продажи «${title}»`;
    case "unavailable":
      return `${store}: нельзя купить «${title}», причину площадка не назвала`;
    default:
      return `${store}: закончился товар «${title}»`;
  }
}

/**
 * Keep the last known prices when this answer has none: the product is sold out or was not read.
 * Its return is then compared with the price it had, not with nothing.
 */
function fillUnknown(snap: ProductSnapshot, old?: Product): ProductSnapshot & { available: boolean } {
  const available = snap.available ?? old?.available ?? true;
  if (!old) return { ...snap, available };
  if (snap.price == null) {
    return { ...snap, available, price: old.price, priceFor: old.priceFor, priceFrom: old.priceFrom, compareAt: old.compareAt };
  }
  return { ...snap, available, compareAt: snap.compareAt === undefined ? old.compareAt : snap.compareAt };
}

/** With sizes the price is that of the cheapest one in stock, so it also moves when a size sells out. */
function priceNews(store: string, title: string, old: Product, snap: ProductSnapshot, drop: boolean): { phrase: string; title: string } {
  if (!old.priceFrom && !snap.priceFrom) {
    const phrase = `${store} ${drop ? "снизил" : "поднял"} цену на «${title}»`;
    return { phrase, title: `${phrase}: ${money(snap.price)}${byCard(snap)} вместо ${money(old.price)}` };
  }
  return {
    phrase: `${store}: минимальная цена «${title}» стала ${drop ? "ниже" : "выше"}`,
    title: `${store}: минимальная цена «${title}» теперь ${money(snap.price)}${byCard(snap)}, была ${money(old.price)}. Возможно, ${drop ? "появился" : "закончился"} дешёвый размер`,
  };
}

/** Compare a fresh catalog with what we stored and record events. Pure apart from the Db. */
export function diffCatalog(db: Db, store: Store, snaps: ProductSnapshot[], opts: DiffOptions): number {
  const ts = opts.ts ?? now();
  const before = new Map(db.products(store.id).map((p) => [p.externalId, { ...p }]));
  const { missing, looksBroken } = findMissing(db, store.id, snaps);
  const gone = opts.gone ?? (looksBroken ? [] : missing.map((p) => p.externalId));
  let events = 0;

  for (const raw of snaps) {
    const old = before.get(raw.externalId);
    const snap = fillUnknown(raw, old);
    // Copy: upsertProduct appends to the same array, and the fake-discount check must
    // only look at prices seen *before* this snapshot.
    const historyBefore = old ? [...db.history(old.id)] : [];
    const p = db.upsertProduct(store.id, snap, ts);
    const base = { storeId: store.id, productId: p.id };
    const title = short(snap.title);

    if (!old) {
      if (!opts.baseline && opts.announceNew !== false) {
        const phrase = `${store.name}: появился товар «${title}»`;
        const cannotBuy = snap.available ? "" : ", но сейчас его не купить";
        db.addEvent({
          ...base,
          type: "new_product",
          severity: "info",
          title: `${phrase}${snap.price == null ? "" : ` за ${priceText(snap)}${byCard(snap)}`}${cannotBuy}`,
          detail: { phrase: phrase + cannotBuy, price: snap.price, priceFor: snap.priceFor, compareAt: snap.compareAt },
        }, ts);
        events++;
      }
      continue;
    }

    // A price by card and a price for everyone are two different prices, not a move.
    const change = old.priceFor === snap.priceFor ? pctChange(old.price, snap.price) : null;
    const moved = change != null && Math.abs(change) >= opts.priceChangeThresholdPct;
    if (moved) {
      const drop = change < 0;
      const news = priceNews(store.name, title, old, snap, drop);
      db.addEvent({
        ...base,
        type: drop ? "price_drop" : "price_rise",
        severity: !drop ? "good" : store.kind === "own" ? "info" : "warn",
        title: news.title,
        detail: { phrase: news.phrase, from: old.price, to: snap.price, priceFor: snap.priceFor, changePct: change, maybeSize: !!(old.priceFrom || snap.priceFrom) },
      }, ts);
      events++;
    }

    if (old.available && !snap.available) {
      db.addEvent({ ...base, type: "out_of_stock", severity: "good", title: cannotBuyTitle(store.name, title, snap.availability), detail: { price: old.price, priceFor: old.priceFor } }, ts);
      events++;
    } else if (!old.available && snap.available) {
      // Stores often flicker a product out of stock for a few hours (inventory syncs, a
      // variant selling through and being restocked). Treat a sell-out that lasted less
      // than FLICKER_HOURS as noise: withdraw it instead of announcing a restock.
      const since = new Date(Date.parse(ts) - FLICKER_HOURS * 3600_000).toISOString();
      const recentOut = db
        .events({ types: ["out_of_stock"], since, limit: 5000 })
        .find((e) => e.productId === p.id && e.status === "new");
      if (recentOut) {
        db.setEventStatus(recentOut.id, "dismissed");
      } else {
        db.addEvent({ ...base, type: "back_in_stock", severity: "info", title: `${store.name}: снова есть «${title}»`, detail: { price: snap.price, priceFor: snap.priceFor } }, ts);
        events++;
      }
    }

    // Fake discount: a "was" price appears (or rises) but the price is not lower than it recently was.
    // A price that moved in the same check is one piece of news, already reported above.
    const newCompare = snap.compareAt ?? null;
    if (!moved && newCompare && snap.price != null && (old.compareAt ?? 0) < newCompare) {
      const recent = historyBefore.filter((h) => h.ts >= minutesAgo(30 * 24 * 60) && h.price != null && h.priceFor === snap.priceFor);
      const recentLow = recent.length ? Math.min(...recent.map((h) => h.price as number)) : null;
      if (recentLow != null && snap.price >= recentLow) {
        db.addEvent({
          ...base,
          type: "fake_discount",
          severity: "info",
          title: `${store.name} поднял зачёркнутую цену до ${money(newCompare)}, но «${title}» дешевле не стал: ${priceText(snap)}${byCard(snap)}, раньше был за ${money(recentLow)}`,
          detail: { phrase: `${store.name} поднял зачёркнутую цену, но «${title}» дешевле не стал`, compareAt: newCompare, price: snap.price, priceFor: snap.priceFor, recentLow },
        }, ts);
        events++;
      }
    }
  }

  for (const externalId of gone) {
    const old = before.get(externalId);
    if (!old) continue;
    db.markRemoved(old.id);
    if (!opts.baseline) {
      db.addEvent({ storeId: store.id, productId: old.id, type: "removed", severity: "info", title: `${store.name}: больше нет карточки «${short(old.title)}»` }, ts);
      events++;
    }
  }
  markOutdatedCuts(db, store.id, new Set(gone), opts.priceChangeThresholdPct);
  db.save();
  return events;
}

/**
 * A price cut waits for the seller only while it holds: nobody should compare with a price that is gone.
 * It comes back when the product returns at the same price, as that is no new event.
 */
function markOutdatedCuts(db: Db, storeId: number, gone: Set<string>, thresholdPct: number): void {
  const moves = db.events({ types: ["price_drop", "price_rise"], limit: Infinity }).filter((e) => e.storeId === storeId);
  const seen = new Set<number>();
  for (const e of moves) {
    const p = db.product(e.productId!);
    const latest = !seen.has(e.productId!);
    seen.add(e.productId!);
    if (e.type !== "price_drop" || (e.status !== "new" && e.status !== "outdated")) continue;

    const drift = p?.priceFor === e.detail.priceFor ? pctChange(e.detail.to as number, p?.price) : null;
    const holds = latest && !!p?.available && !gone.has(p.externalId) && drift != null && Math.abs(drift) < thresholdPct;
    const status = holds ? "new" : "outdated";
    if (status !== e.status) db.setEventStatus(e.id, status);
  }
}

export async function runSpy(ctx: AgentContext, store: Store): Promise<AgentResult> {
  const adapter = byName(store.platform, ctx.fetcher);
  ctx.log(`🕵️  Смотрим магазин ${store.name} (${store.url})`);
  const spentBefore = ctx.fetcher.spent;
  try {
    const { products, complete, cut } = await adapter.fetchCatalog(parseStoreLink(store.url).sellerId, store.limit);
    if (!products.length) throw new Error("площадка показала пустой магазин. Старые данные оставили, проверим ещё раз в следующий раз");

    // In a store read in part a missing product just did not make it into the first `limit`:
    // stop showing it rather than keep its old price, and spend no credits on it.
    if (cut) {
      const read = new Set(products.map((p) => p.externalId));
      for (const p of ctx.db.products(store.id)) if (!read.has(p.externalId)) ctx.db.markRemoved(p.id);
    }

    // Longest unseen first, so with more missing products than the limit everyone gets a turn.
    // No "looks broken" guard here: each one is looked up before anything is said about it.
    const { missing } = findMissing(ctx.db, store.id, products);
    const toCheck = missing.sort((a, b) => a.lastSeen.localeCompare(b.lastSeen)).slice(0, ctx.settings.missingCheckLimit);
    const { found, gone } = await adapter.checkMissing(toCheck.map((p) => p.externalId));

    // Baseline until the store has been read successfully once. (A first check that failed
    // must not turn the next successful one into "1,000 new products".)
    const baseline = ctx.db.products(store.id, true).length === 0;
    const events = diffCatalog(ctx.db, store, [...products, ...found], {
      priceChangeThresholdPct: ctx.settings.priceChangeThresholdPct,
      baseline,
      announceNew: store.listComplete,
      gone,
    });
    ctx.db.updateStore(store.id, { lastChecked: now(), lastError: null, listComplete: complete });

    const unchecked = missing.length - found.length - gone.length;
    const summary = [
      baseline
        ? `${store.name}: запомнили ${count(products.length, "товар", "товара", "товаров")}, изменения покажем со следующей проверки`
        : `${store.name}: проверили ${count(products.length, "товар", "товара", "товаров")}, ${events ? count(events, "изменение", "изменения", "изменений") : "изменений нет"}`,
      complete ? "" : cut ? `это не весь магазин, смотрим первые ${products.length}` : "список прочитан не весь",
      unchecked > 0 ? `${count(unchecked, "товар пропал", "товара пропали", "товаров пропали")} из списка, сверим позже` : "",
      creditsText(ctx, spentBefore),
    ];
    return { summary: summary.filter(Boolean).join("; "), events };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    ctx.db.updateStore(store.id, { lastChecked: now(), lastError: msg });
    throw new Error(`${store.name}: ${msg}`);
  }
}

function creditsText({ fetcher }: AgentContext, spentBefore: number): string {
  const spent = fetcher.spent - spentBefore;
  if (!spent) return "";
  return `кредитов потрачено ${spent}${fetcher.remaining == null ? "" : `, осталось ${fetcher.remaining}`}`;
}
