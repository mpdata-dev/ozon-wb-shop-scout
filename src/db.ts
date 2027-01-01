/**
 * Local storage: one human-readable JSON file in ~/.shop-scout.
 *
 * No database server and no native modules, so one npx command works everywhere.
 * Price history only stores a point when something changes, which keeps the
 * file small even when watching thousands of products.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scoutHome } from "./config.js";
import type {
  EventStatus,
  EventType,
  ScoutEvent,
  PricePoint,
  Product,
  ProductSnapshot,
  Run,
  Severity,
  Store,
  StoreKind,
} from "./models.js";

export const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

interface Data {
  version: 1;
  seq: number;
  stores: Store[];
  products: Product[];
  history: Record<string, PricePoint[]>; // "p:<productId>"
  events: ScoutEvent[];
  runs: Run[];
}

const empty = (): Data => ({
  version: 1,
  seq: 0,
  stores: [],
  products: [],
  history: {},
  events: [],
  runs: [],
});

const MAX_EVENTS = 5000;
const MAX_RUNS = 500;
const MAX_POINTS = 400;

export interface NewEvent {
  type: EventType;
  title: string;
  severity?: Severity;
  storeId?: number | null;
  productId?: number | null;
  detail?: Record<string, unknown>;
}

export class Db {
  readonly path: string;
  private d: Data;

  constructor(path?: string) {
    this.path = path ?? join(scoutHome(), "data.json");
    this.d = this.read();
  }

  private read(): Data {
    return existsSync(this.path) ? { ...empty(), ...JSON.parse(readFileSync(this.path, "utf8")) } : empty();
  }

  /** Takes what another process has saved. Changes that are not saved are lost. */
  reload(): void {
    this.d = this.read();
  }

  save(): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.d));
    renameSync(tmp, this.path);
  }

  private id(): number {
    return ++this.d.seq;
  }

  reset(): void {
    this.d = empty();
    this.save();
  }

  // ---------------------------------------------------------------- stores
  addStore(name: string, url: string, platform: string, kind: StoreKind = "competitor", limit = 100): Store {
    const existing = this.d.stores.find((s) => s.url === url);
    if (existing) return existing;
    const store: Store = { id: this.id(), name, url, platform, kind, limit, addedAt: now() };
    this.d.stores.push(store);
    this.save();
    return store;
  }

  stores(): Store[] {
    return this.d.stores;
  }

  store(id: number): Store | undefined {
    return this.d.stores.find((s) => s.id === id);
  }

  updateStore(id: number, patch: Partial<Store>): void {
    const s = this.store(id);
    if (s) Object.assign(s, patch);
    this.save();
  }

  removeStore(id: number): void {
    const ids = new Set(this.d.products.filter((p) => p.storeId === id).map((p) => p.id));
    this.d.stores = this.d.stores.filter((s) => s.id !== id);
    this.d.products = this.d.products.filter((p) => p.storeId !== id);
    for (const pid of ids) delete this.d.history[`p:${pid}`];
    this.save();
  }

  storeStats(id: number) {
    const ps = this.products(id);
    const priced = ps.filter((p) => p.available && p.price != null);
    return {
      productCount: ps.length,
      outOfStock: ps.filter((p) => !p.available).length,
      onSale: ps.filter((p) => p.compareAt).length,
      avgPrice: priced.length ? Math.round((priced.reduce((a, p) => a + (p.price ?? 0), 0) / priced.length) * 100) / 100 : null,
    };
  }

  // ---------------------------------------------------------------- products
  products(storeId?: number, includeRemoved = false): Product[] {
    return this.d.products.filter(
      (p) => (storeId == null || p.storeId === storeId) && (includeRemoved || !p.removed),
    );
  }

  product(id: number): Product | undefined {
    return this.d.products.find((p) => p.id === id);
  }

  /** Insert or update a product and append a history point when anything changed. */
  upsertProduct(storeId: number, snap: ProductSnapshot & { available: boolean }, ts = now()): Product {
    let p = this.d.products.find((x) => x.storeId === storeId && x.externalId === snap.externalId);
    if (p) {
      Object.assign(p, snap, { lastSeen: ts, removed: false });
    } else {
      p = { ...snap, id: this.id(), storeId, firstSeen: ts, lastSeen: ts, removed: false };
      this.d.products.push(p);
    }
    this.pushPoint(`p:${p.id}`, { ts, price: snap.price, priceFor: snap.priceFor, compareAt: snap.compareAt ?? null, available: snap.available });
    return p;
  }

  markRemoved(productId: number): void {
    const p = this.product(productId);
    if (p) p.removed = true;
  }

  private pushPoint(key: string, point: PricePoint): void {
    const list = (this.d.history[key] ??= []);
    const last = list[list.length - 1];
    if (last && last.price === point.price && last.priceFor === point.priceFor && last.available === point.available && (last.compareAt ?? null) === (point.compareAt ?? null)) {
      return;
    }
    list.push(point);
    if (list.length > MAX_POINTS) list.splice(0, list.length - MAX_POINTS);
  }

  history(id: number): PricePoint[] {
    return this.d.history[`p:${id}`] ?? [];
  }

  // ---------------------------------------------------------------- events
  addEvent(e: NewEvent, ts = now()): ScoutEvent {
    const ev: ScoutEvent = {
      id: this.id(),
      ts,
      type: e.type,
      severity: e.severity ?? "info",
      title: e.title,
      storeId: e.storeId ?? null,
      productId: e.productId ?? null,
      detail: e.detail ?? {},
      status: "new",
    };
    this.d.events.push(ev);
    if (this.d.events.length > MAX_EVENTS) this.d.events.splice(0, this.d.events.length - MAX_EVENTS);
    return ev;
  }

  events(opts: { status?: EventStatus; types?: EventType[]; limit?: number; since?: string } = {}) {
    let list = [...this.d.events];
    if (opts.status) list = list.filter((e) => e.status === opts.status);
    if (opts.types) list = list.filter((e) => opts.types!.includes(e.type));
    if (opts.since) list = list.filter((e) => e.ts >= opts.since!);
    list.sort((a, b) => (a.ts === b.ts ? b.id - a.id : b.ts.localeCompare(a.ts)));
    return list.slice(0, opts.limit ?? 200).map((e) => this.enrich(e));
  }

  private enrich(e: ScoutEvent) {
    const p = e.productId != null ? this.product(e.productId) : undefined;
    const s = e.storeId != null ? this.store(e.storeId) : undefined;
    return {
      ...e,
      storeName: s?.name ?? null,
      platform: s?.platform ?? null,
      productTitle: p?.title ?? null,
      productImage: p?.image ?? null,
      productUrl: p?.url || null,
      productPrice: p?.price ?? null,
    };
  }

  setEventStatus(id: number, status: EventStatus): void {
    const e = this.d.events.find((x) => x.id === id);
    if (e) e.status = status;
    this.save();
  }

  // ---------------------------------------------------------------- runs
  logRun(agent: string, decision: string, summary: string, ok = true, ts = now()): void {
    this.d.runs.push({ id: this.id(), ts, agent, decision, summary, ok });
    if (this.d.runs.length > MAX_RUNS) this.d.runs.splice(0, this.d.runs.length - MAX_RUNS);
    this.save();
  }

  runs(limit = 30): Run[] {
    return [...this.d.runs].sort((a, b) => b.ts.localeCompare(a.ts) || b.id - a.id).slice(0, limit);
  }

  lastRun(agent: string): Run | undefined {
    return this.runs(MAX_RUNS).find((r) => r.agent === agent);
  }
}
