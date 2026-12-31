/** The whole path from the API to events, on a local server that answers with the examples of the contract. */
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentContext } from "../src/agents/context.js";
import { cycle } from "../src/agents/planner.js";
import { runSpy } from "../src/agents/spy.js";
import { Brain } from "../src/brain.js";
import { DEFAULT_SETTINGS } from "../src/config.js";
import { Db } from "../src/db.js";
import { Fetcher } from "../src/http.js";
import type { Store } from "../src/models.js";
import { addStore, estimateStores } from "../src/services.js";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8"));

const CONTRACT: Record<string, Record<string, string[] | null>> = JSON.parse(readFileSync(join(__dirname, "fixtures", "contract_params.json"), "utf8")).routes;

/** Query parameters and their values that the contract of the API does not have: it answers 422 to them. */
function wrongParams(url: URL): string[] {
  const route = Object.keys(CONTRACT).find((r) => new RegExp(`^${r.replace(/\{\w+\}/g, "[^/]+")}$`).test(url.pathname));
  if (!route) return [`${url.pathname} is not in the contract`];
  return [...url.searchParams].flatMap(([name, value]) => {
    if (!(name in CONTRACT[route])) return [`${url.pathname}: ${name}`];
    const allowed = CONTRACT[route][name];
    return allowed ? value.split(",").filter((v) => !allowed.includes(v)).map((v) => `${url.pathname}: ${name}=${v}`) : [];
  });
}

let server: Server;
let calls: URL[];
let auth: string | undefined;
/** Answers by path; a function may change between checks. */
let answers: Record<string, (url: URL) => { status?: number; body: any }>;
let ctx: AgentContext;

const listing = (products: any[], extra = {}) => ({ body: { products, products_complete: true, next_cursor: null, meta: { credits_charged: 1, credits_remaining: 900 }, ...extra } });
const soldOut = (id: string) => ({ id, title: "Кружка", url: "", availability: "sold_out", price: null, special_price: null });

beforeEach(async () => {
  calls = [];
  answers = {
    "/v1/wb/sellers/1418867": () => ({ body: fixture("wb_seller.json") }),
    "/v1/ozon/sellers/50771": () => ({ body: fixture("seller.json") }),
    "/v1/wb/products": () => listing(fixture("wb_search.json").products),
    "/v1/ozon/products": () => listing(fixture("search.json").products),
  };
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    calls.push(url);
    auth = req.headers.authorization;
    const { status = 200, body } = answers[url.pathname](url);
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const settings = { ...DEFAULT_SETTINGS, brain: "off" as const };
  ctx = {
    db: new Db(join(mkdtempSync(join(tmpdir(), "scout-")), "db.json")),
    settings,
    fetcher: new Fetcher(0, () => "test", `http://127.0.0.1:${(server.address() as AddressInfo).port}`, 1500),
    brain: new Brain(settings, "off"),
    log: () => {},
  };
});
afterEach(() => {
  server.close();
  expect(calls.flatMap(wrongParams)).toEqual([]);
});

const pricesCalls = () => calls.filter((u) => u.pathname.endsWith("/prices"));
const news = () => ctx.db.events().filter((e) => e.type !== "brief" && e.type !== "opportunity");

describe.each([
  ["Wildberries", "wildberries.ru/seller/1418867", "/v1/wb/products", "wb_search.json", "JOYCITY", "price"],
  ["Ozon", "ozon.ru/seller/50771", "/v1/ozon/products", "search.json", "Tasty Coffee", "special_price"],
])("%s store", (_label, url, path, file, name, priceField) => {
  it("two checks with one changed price give exactly one event", async () => {
    const store = await addStore(ctx, { url });
    expect(store.name).toBe(name);
    expect(auth).toBe("Bearer test");
    await runSpy(ctx, store);
    expect(news()).toHaveLength(0);

    const changed = fixture(file).products;
    changed[0][priceField] = Math.round(changed[0][priceField] * 0.8);
    answers[path] = () => listing(changed);
    await runSpy(ctx, store);
    await runSpy(ctx, store);
    expect(news().map((e) => e.type)).toEqual(["price_drop"]);
    expect(news()[0].title).toContain(`${name} снизил цену на`);
  });
});

describe("many products left a whole list at once", () => {
  it("looks them up in turns instead of giving up", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ ...fixture("wb_search.json").products[0], id: String(1000 + i) }));
    const store = await addStore(ctx, { url: "wildberries.ru/seller/1418867" });
    answers["/v1/wb/products"] = () => listing(rows);
    await runSpy(ctx, store);
    answers["/v1/wb/products"] = () => listing(rows.slice(0, 5));
    answers["/v1/wb/prices"] = (url) => ({ body: { products: url.searchParams.get("product_ids")!.split(",").map(soldOut), errors: [], not_read: [] } });
    expect((await runSpy(ctx, store)).summary).toContain("13\u00a0товаров пропали из списка, сверим позже");
    await runSpy(ctx, store);
    await runSpy(ctx, store);
    expect(news()).toHaveLength(25);
    expect(ctx.db.storeStats(store.id).outOfStock).toBe(25);
  });
});

describe("a product that left the list", () => {
  let store: Store;
  const [first, second, third] = fixture("wb_search.json").products;
  beforeEach(async () => {
    store = await addStore(ctx, { url: "wildberries.ru/seller/1418867" });
    await runSpy(ctx, store);
    answers["/v1/wb/products"] = () => listing([first, second]);
  });

  it("is sold out when /prices says so, and is not looked up again", async () => {
    answers["/v1/wb/prices"] = () => ({ body: { products: [soldOut(third.id)], errors: [], not_read: [] } });
    await runSpy(ctx, store);
    await runSpy(ctx, store);
    expect(news().map((e) => e.type)).toEqual(["out_of_stock"]);
    expect(pricesCalls()).toHaveLength(1);
    expect(pricesCalls()[0].searchParams.get("product_ids")).toBe(third.id);
  });

  it("is removed only when the marketplace does not know it", async () => {
    answers["/v1/wb/prices"] = () => ({ body: { products: [], errors: [{ id: third.id, code: "not_found" }], not_read: [] } });
    await runSpy(ctx, store);
    expect(news().map((e) => e.type)).toEqual(["removed"]);
  });

  it("is no news while it is on sale", async () => {
    answers["/v1/wb/prices"] = () => ({ body: { products: [third], errors: [], not_read: [] } });
    await runSpy(ctx, store);
    expect(news()).toHaveLength(0);
  });

  it("is no news when it could not be looked up, and the summary says so", async () => {
    answers["/v1/wb/prices"] = () => ({ body: { products: [], errors: [], not_read: [third.id], retry_after_seconds: 5 } });
    const { summary } = await runSpy(ctx, store);
    expect(news()).toHaveLength(0);
    expect(summary).toContain("1\u00a0товар пропал из списка, сверим позже");
    expect(ctx.db.products(store.id)).toHaveLength(3);
  });
});

describe("a store read in part", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ ...fixture("wb_search.json").products[0], id: String(1000 + i) }));
  const part = (some: any[]) => () => listing(some, { products_complete: false, incomplete_reason: "not_loaded", next_cursor: "more" });

  it("shows only what the last check read: no old prices, no lookups, no news", async () => {
    const store = await addStore(ctx, { url: "wildberries.ru/seller/1418867", limit: 60 });
    answers["/v1/wb/products"] = () => listing(rows);
    await runSpy(ctx, store);

    await addStore(ctx, { url: store.url, limit: 20 });
    answers["/v1/wb/products"] = part(rows.slice(0, 20));
    const { summary } = await runSpy(ctx, store);
    expect(summary).toContain("это не весь магазин, смотрим первые 20");
    expect(ctx.db.products(store.id)).toHaveLength(20);

    answers["/v1/wb/products"] = part(rows.slice(10, 30));
    await runSpy(ctx, store);
    expect(ctx.db.products(store.id).map((p) => p.externalId).sort()).toEqual(rows.slice(10, 30).map((r) => r.id));
    expect(news()).toHaveLength(0);
    expect(pricesCalls()).toHaveLength(0);
  });

  it("goes on by cursor until the end of the list", async () => {
    const rows = fixture("search.json").products;
    const store = await addStore(ctx, { url: "ozon.ru/seller/50771" });
    answers["/v1/ozon/products"] = (url) => (url.searchParams.has("cursor") ? listing([rows[2]]) : listing(rows.slice(0, 2), { products_complete: false, next_cursor: "next" }));
    await runSpy(ctx, store);
    expect(ctx.db.products(store.id)).toHaveLength(3);
  });
});

describe("failures", () => {
  const problem = (status: number, code: string, extra = {}) => () => ({ status, body: { status, code, detail: "x", credits_charged: 0, ...extra } });

  it.each([
    ["insufficient_credits", problem(402, "insufficient_credits", { credits_required: 5, credits_remaining: 1 }), /нужно 5, осталось 1/],
    ["unauthorized", problem(401, "unauthorized"), /Ключ MPData не подошёл/],
    ["rate_limited", problem(429, "rate_limited", { retry_after_seconds: 60 }), /Слишком много запросов/],
    ["an empty store", () => listing([]), /пустой магазин/],
  ])("%s: keeps the products, records no events, says why", async (_name, answer, text) => {
    const store = await addStore(ctx, { url: "wildberries.ru/seller/1418867" });
    await cycle(ctx, true);
    answers["/v1/wb/products"] = answer;
    await cycle(ctx, true);
    expect(ctx.db.store(store.id)!.lastError).toMatch(text);
    expect(ctx.db.products(store.id)).toHaveLength(3);
    expect(news()).toHaveLength(0);
  });

  it("the brief names a store that was not checked", async () => {
    await addStore(ctx, { url: "wildberries.ru/seller/1418867" });
    await addStore(ctx, { url: "ozon.ru/seller/50771" });
    await cycle(ctx, true);
    answers["/v1/ozon/products"] = problem(502, "upstream_error");
    answers["/v1/wb/products"] = () => listing([...fixture("wb_search.json").products, { ...fixture("wb_search.json").products[0], id: "77" }]);
    await cycle(ctx, true);
    const text = String(ctx.db.events({ types: ["brief"] })[0].detail.markdown);
    expect(text).toMatch(/^Снижений цен не нашли, но проверили не все магазины/);
    expect(text).toContain("Не удалось проверить: Tasty Coffee.");
  });

  it("a refused key stops counting as a good one", async () => {
    answers["/v1/wb/sellers/1418867"] = problem(401, "unauthorized");
    expect(ctx.fetcher.keyState()).toBe("saved");
    await expect(addStore(ctx, { url: "wildberries.ru/seller/1418867" })).rejects.toThrow(/не подошёл/);
    expect(ctx.fetcher.keyState()).toBe("refused");
  });

  it("waits as long as the API asks and goes on", async () => {
    let n = 0;
    answers["/v1/wb/products"] = () => (n++ ? listing(fixture("wb_search.json").products) : problem(429, "rate_limited", { retry_after_seconds: 1 })());
    const store = await addStore(ctx, { url: "wildberries.ru/seller/1418867" });
    await runSpy(ctx, store);
    expect(ctx.db.products(store.id)).toHaveLength(3);
  });

  it("an unknown seller is not added", async () => {
    answers["/v1/wb/sellers/1418867"] = problem(404, "not_found");
    await expect(addStore(ctx, { url: "wildberries.ru/seller/1418867" })).rejects.toThrow(/не знает такого продавца/);
    expect(ctx.db.stores()).toHaveLength(0);
  });

  it("without a key says what the key gives and where to get it", async () => {
    ctx.fetcher = new Fetcher(0, () => null);
    await expect(addStore(ctx, { url: "wildberries.ru/seller/1418867" })).rejects.toThrow(/Есть бесплатный тариф, без карты.*app\.mpdata\.dev/);
  });
});

describe("cost before the first check", () => {
  const plain = (text?: string) => text?.replace(/\s/g, " ");

  // The numbers of https://mpdata.dev/docs/credits.md, the upper ones where it gives a range.
  it.each([["ozon.ru/seller/50771", 40, 6], ["ozon.ru/seller/50771", 100, 14], ["wildberries.ru/seller/1418867", 100, 2], ["wildberries.ru/seller/1418867", 500, 6]])("%s, %i products: %i credits", (url, limit, credits) => {
    expect(plain(estimateStores(ctx, [{ url, limit }]).stores[0].text)).toContain(`следующие около ${credits}.`);
  });

  // Ozon, 40 products: 6 a check, one more request for the name of a new store.
  it.each([[1440, 181], [10080, 31]])("every %i minutes: whole checks of 30 days, the first included", (every, monthly) => {
    expect(estimateStores(ctx, [{ url: "ozon.ru/seller/50771", limit: 40 }], every).monthly).toBe(monthly);
  });

  it("asks for no name the seller gave", () => {
    const e = estimateStores(ctx, [{ url: "ozon.ru/seller/50771", limit: 40, name: "Магазин" }]);
    expect(plain(e.stores[0].text)).toContain("первая проверка возьмёт около 6 кредитов");
    expect(e.monthly).toBe(180);
  });

  it("counts a watched store from its last check", () => {
    const { id } = ctx.db.addStore("Магазин", "https://www.ozon.ru/seller/50771/", "ozon", "competitor", 40);
    ctx.db.updateStore(id, { lastChecked: new Date(Date.now() - 3600_000).toISOString() });
    // Checked an hour ago, then weekly: four checks of 6 in the next 30 days.
    expect(estimateStores(ctx, [], 10080).monthly).toBe(24);
    expect(estimateStores(ctx, [{ url: "ozon.ru/seller/50771", limit: 40 }], 10080).monthly).toBe(24);
  });

  it("sums a month of all stores, without a request", () => {
    const e = estimateStores(ctx, [{ url: "ozon.ru/seller/50771", limit: 40 }, { url: "wildberries.ru/seller/1418867", limit: 40 }, { url: "shop.example" }]);
    expect(plain(e.stores[0].text)).toContain("первая проверка возьмёт около 7 кредитов MPData, следующие около 6");
    expect(plain(e.stores[1].text)).toContain("первая проверка возьмёт около 2 кредитов MPData, следующие около 1");
    expect(e.stores[2].error).toMatch(/не Ozon и не Wildberries/);
    expect(plain(e.total)).toContain("около 212 кредитов в месяц");
    expect(calls).toHaveLength(0);
  });
});
