/**
 * The adapter contract. One adapter = one marketplace.
 *
 * Both marketplaces answer through the same mpdata API, so the calls live here.
 * An adapter owns what differs: links, the price it compares and what a credit buys.
 */
import type { Fetcher } from "../http.js";
import type { PriceFor, ProductSnapshot } from "../models.js";

/** One call of the API reads at most this many rows of a list and this many prices. */
const LIST_CALL = 500;
const PRICES_CALL = 12;

export interface AdapterInfo {
  /** Id stored with each store and used in the API path. */
  name: "ozon" | "wb";
  /** Human label shown in the dashboard. */
  label: string;
  /** About how many products of a list one credit pays for: less than a full page, as some pages come short. */
  productsPerCredit: number;
  /** How many products of a store to watch unless told otherwise. */
  defaultLimit: number;
  /** The list of a store ends here: the marketplace shows no more. */
  maxLimit: number;
  /** Recognise a link by its domain. */
  matches(host: string): boolean;
  /** Seller id from the path of a store page. */
  sellerId(path: string): string | null;
  storeUrl(sellerId: string): string;
}

export interface Catalog {
  products: ProductSnapshot[];
  /** true: this is the whole store. */
  complete: boolean;
  /** The store is bigger than what we read: the rest did not make it into the first `limit`. */
  cut: boolean;
}

export interface MissingCheck {
  /** The marketplace still knows them: on sale or sold out. */
  found: ProductSnapshot[];
  /** The marketplace has no such product any more. */
  gone: string[];
}

/** The fields of an API product that adapters read. */
export interface ApiProduct {
  id: string;
  title?: string;
  url?: string;
  availability?: string;
  price?: number | null;
  special_price?: number | null;
  old_price?: number | null;
  price_is_from?: boolean;
  image_urls?: string[];
  brand?: { name?: string } | null;
}

export abstract class Adapter {
  constructor(protected fetcher: Fetcher) {}
  abstract readonly info: AdapterInfo;
  protected abstract snapshot(row: ApiProduct): ProductSnapshot;

  async fetchStoreName(sellerId: string): Promise<string> {
    const answer = await this.fetcher.json(`/v1/${this.info.name}/sellers/${sellerId}`);
    return answer.sellers[0].name;
  }

  async fetchCatalog(sellerId: string, limit: number): Promise<Catalog> {
    const rows = new Map<string, ApiProduct>();
    let cursor: string | null = null;
    let complete = false;
    let reason: string | undefined;
    do {
      const answer: any = await this.fetcher.json(`/v1/${this.info.name}/products`, {
        seller_ids: sellerId,
        limit: Math.min(limit - rows.size, LIST_CALL),
        ...(cursor ? { cursor } : {}),
      });
      for (const row of answer.products) rows.set(row.id, row);
      cursor = answer.next_cursor;
      complete = answer.products_complete;
      reason = answer.incomplete_reason;
    } while (cursor && rows.size < limit);
    return { products: [...rows.values()].map((row) => this.snapshot(row)), complete, cut: cursor != null || reason === "not_shown" };
  }

  /** Ask for the price of products that left the list: that alone does not mean they were removed. */
  async checkMissing(ids: string[]): Promise<MissingCheck> {
    const out: MissingCheck = { found: [], gone: [] };
    for (let i = 0; i < ids.length; i += PRICES_CALL) {
      const answer = await this.fetcher.json(`/v1/${this.info.name}/prices`, {
        product_ids: ids.slice(i, i + PRICES_CALL).join(","),
      });
      out.found.push(...answer.products.map((row: ApiProduct) => this.snapshot(row)));
      out.gone.push(...answer.errors.filter((e: any) => e.code === "not_found").map((e: any) => e.id));
    }
    return out;
  }
}

/** What both marketplaces have in common once the adapter has chosen the price. */
export function toSnapshot(row: ApiProduct, price: number | null, priceFor: PriceFor): ProductSnapshot {
  return {
    externalId: row.id,
    title: row.title ?? `Товар ${row.id}`,
    url: row.url ?? "",
    price,
    priceFor,
    priceFrom: row.price_is_from ?? false,
    compareAt: row.old_price === undefined ? undefined : row.old_price != null && price != null && row.old_price > price ? row.old_price : null,
    available: row.availability == null ? null : row.availability === "in_stock",
    availability: row.availability,
    image: row.image_urls?.[0] ?? null,
    vendor: row.brand?.name ?? null,
  };
}
