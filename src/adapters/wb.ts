/**
 * Wildberries stores.
 *
 * Wildberries leaves sold-out products out of a list, so a product that is
 * missing has to be looked up before anything is said about it.
 */
import type { ProductSnapshot } from "../models.js";
import { Adapter, type AdapterInfo, type ApiProduct, toSnapshot } from "./base.js";

/** Pure parser: easy to test with a saved answer in tests/fixtures/. */
export function snapshotFromWb(row: ApiProduct): ProductSnapshot {
  return toSnapshot(row, row.price ?? null, "all");
}

export const wbInfo: AdapterInfo = {
  name: "wb",
  label: "Wildberries",
  productsPerCredit: 90,
  defaultLimit: 500,
  maxLimit: 6000,
  matches: (host) => /(^|\.)(wildberries\.[a-z]+|wb\.ru)$/.test(host),
  sellerId: (path) => path.match(/^\/seller\/(\d+)(?:\/|$)/)?.[1] ?? null,
  storeUrl: (id) => `https://www.wildberries.ru/seller/${id}`,
};

export class WbAdapter extends Adapter {
  readonly info = wbInfo;

  protected snapshot(row: ApiProduct): ProductSnapshot {
    return snapshotFromWb(row);
  }
}
