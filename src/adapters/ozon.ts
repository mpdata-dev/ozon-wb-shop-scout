/**
 * Ozon stores.
 *
 * A list of Ozon gives the price by card and rarely the price for everyone, so
 * the price by card is what we compare from check to check.
 */
import type { ProductSnapshot } from "../models.js";
import { Adapter, type AdapterInfo, type ApiProduct, toSnapshot } from "./base.js";

/** Pure parser: easy to test with a saved answer in tests/fixtures/. */
export function snapshotFromOzon(row: ApiProduct): ProductSnapshot {
  return row.special_price != null ? toSnapshot(row, row.special_price, "card") : toSnapshot(row, row.price ?? null, "all");
}

export const ozonInfo: AdapterInfo = {
  name: "ozon",
  label: "Ozon",
  productsPerCredit: 7.5,
  defaultLimit: 100,
  maxLimit: 9500,
  matches: (host) => /(^|\.)ozon\.[a-z]+$/.test(host),
  sellerId: (path) => path.match(/^\/seller\/(?:[^/]*-)?(\d+)(?:\/|$)/)?.[1] ?? null,
  storeUrl: (id) => `https://www.ozon.ru/seller/${id}/`,
};

export class OzonAdapter extends Adapter {
  readonly info = ozonInfo;

  protected snapshot(row: ApiProduct): ProductSnapshot {
    return snapshotFromOzon(row);
  }
}
