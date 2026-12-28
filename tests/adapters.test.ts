import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStoreLink } from "../src/adapters/index.js";
import { snapshotFromOzon } from "../src/adapters/ozon.js";
import { snapshotFromWb } from "../src/adapters/wb.js";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8")).products;

describe("store links", () => {
  it.each([
    ["https://www.ozon.ru/seller/tasty-coffee-50771/?miniapp=seller_50771", "ozon", "50771"],
    ["ozon.ru/seller/50771/products", "ozon", "50771"],
    ["https://www.wildberries.ru/seller/1418867?sort=popular", "wb", "1418867"],
  ])("%s", (url, name, id) => {
    const link = parseStoreLink(url);
    expect([link.info.name, link.sellerId]).toEqual([name, id]);
  });

  it.each(["https://www.ozon.ru/product/647737796/", "https://shop.example/seller/1", "ozon", "https://notozon.ru/seller/1"])("explains what is wrong with %s", (url) => {
    expect(() => parseStoreLink(url)).toThrow(/скопируйте адрес/);
  });
});

describe("ozon", () => {
  it("compares the price by card, as a list has no price for everyone", () => {
    const [row] = fixture("search.json");
    expect(snapshotFromOzon(row)).toMatchObject({ externalId: "6229033529", price: 1890, priceFor: "card", compareAt: 15000, available: true, image: row.image_urls[0] });
  });

  it("falls back to the price for everyone and says so", () => {
    expect(snapshotFromOzon({ id: "1", price: 500, special_price: null, availability: "in_stock" })).toMatchObject({ price: 500, priceFor: "all" });
  });

  it("reads a sold-out product without inventing a price", () => {
    expect(snapshotFromOzon(fixture("prices.json")[0])).toMatchObject({ price: null, available: false, availability: "sold_out" });
  });

  it("does not call a product sold out when the marketplace did not say", () => {
    expect(snapshotFromOzon({ id: "1" }).available).toBeNull();
  });
});

describe("wildberries", () => {
  it("compares the price for everyone, not the one with WB Wallet", () => {
    const [row] = fixture("wb_search.json");
    expect(snapshotFromWb(row)).toMatchObject({ externalId: "261715291", price: 634, priceFor: "all", compareAt: 1999, vendor: "Rabbits Pause", image: row.image_urls[0] });
  });

  it("marks a price that differs between sizes", () => {
    expect(snapshotFromWb(fixture("wb_prices.json")[0]).priceFrom).toBe(true);
  });
});
