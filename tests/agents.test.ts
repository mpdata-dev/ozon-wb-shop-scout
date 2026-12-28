import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { plainBrief, runBrief } from "../src/agents/brief.js";
import type { AgentContext } from "../src/agents/context.js";
import { planNext } from "../src/agents/planner.js";
import { findCandidates, runScout, similarity, tokens } from "../src/agents/scout.js";
import { diffCatalog } from "../src/agents/spy.js";
import { Brain } from "../src/brain.js";
import { DEFAULT_SETTINGS } from "../src/config.js";
import { Db } from "../src/db.js";
import { Fetcher } from "../src/http.js";
import type { ProductSnapshot, Store } from "../src/models.js";

const snap = (id: string, title: string, price: number, extra: Partial<ProductSnapshot> = {}): ProductSnapshot => ({
  externalId: id,
  title,
  url: `https://s.example/products/${id}`,
  price,
  available: true,
  ...extra,
});
const day = (d: number) => new Date(Date.UTC(2026, 10, 1 + d)).toISOString();

let ctx: AgentContext;
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const settings = { ...DEFAULT_SETTINGS, brain: "off" as const };
  ctx = { db: new Db(join(dir, "db.json")), settings, fetcher: new Fetcher(0, () => "test"), brain: new Brain(settings, "off"), log: () => {} };
});

describe("Spy diff", () => {
  it("saves a silent baseline, then reports changes", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const n0 = diffCatalog(ctx.db, store, [snap("a", "Lick Mat", 15), snap("b", "Fountain", 40)], { priceChangeThresholdPct: 3, baseline: true, ts: day(0) });
    expect(n0).toBe(0);

    const n1 = diffCatalog(
      ctx.db,
      store,
      [snap("a", "Lick Mat", 12), snap("b", "Fountain", 40, { available: false }), snap("c", "Cat Tunnel", 22)],
      { priceChangeThresholdPct: 3, baseline: false, ts: day(1) },
    );
    expect(n1).toBe(3);
    const types = ctx.db.events().map((e) => e.type).sort();
    expect(types).toEqual(["new_product", "out_of_stock", "price_drop"]);
  });

  it("ignores price noise below the threshold", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    diffCatalog(ctx.db, store, [snap("a", "Lick Mat", 15)], { priceChangeThresholdPct: 3, baseline: true });
    expect(diffCatalog(ctx.db, store, [snap("a", "Lick Mat", 15.2)], { priceChangeThresholdPct: 3, baseline: false })).toBe(0);
  });

  it("flags a discount that is not really a discount", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    diffCatalog(ctx.db, store, [snap("a", "Dog Bed", 45)], { ...opts, baseline: true, ts: new Date(Date.now() - 10 * 864e5).toISOString() });
    diffCatalog(ctx.db, store, [snap("a", "Dog Bed", 49)], { ...opts, ts: new Date(Date.now() - 5 * 864e5).toISOString() });
    diffCatalog(ctx.db, store, [snap("a", "Dog Bed", 49, { compareAt: 69 })], opts);
    expect(ctx.db.events({ types: ["fake_discount"] })).toHaveLength(1);
  });

  it("treats a real cut with a crossed-out price as a price drop, not a fake discount", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    diffCatalog(ctx.db, store, [snap("k", "Keyboard", 119.99)], { ...opts, baseline: true, ts: new Date(Date.now() - 864e5).toISOString() });
    diffCatalog(ctx.db, store, [snap("k", "Keyboard", 95.99, { compareAt: 119.99 })], opts);
    expect(ctx.db.events({ types: ["fake_discount"] })).toHaveLength(0);
    expect(ctx.db.events({ types: ["price_drop"] })).toHaveLength(1);
  });

  it("withdraws a sell-out that flickers back within hours instead of announcing a restock", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const t = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    diffCatalog(ctx.db, store, [snap("a", "Case", 20)], { priceChangeThresholdPct: 3, baseline: true, ts: t(30) });
    diffCatalog(ctx.db, store, [snap("a", "Case", 20, { available: false })], { priceChangeThresholdPct: 3, baseline: false, ts: t(2) });
    diffCatalog(ctx.db, store, [snap("a", "Case", 20)], { priceChangeThresholdPct: 3, baseline: false, ts: t(1) });
    expect(ctx.db.events({ types: ["back_in_stock"] })).toHaveLength(0);
    expect(ctx.db.events({ types: ["out_of_stock"] })[0].status).toBe("dismissed");
  });

  it("does not report a mass removal when most of a catalog vanishes at once", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const many = Array.from({ length: 40 }, (_, i) => snap(`p${i}`, `Product ${i}`, 10 + i));
    diffCatalog(ctx.db, store, many, { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, store, many.slice(0, 5), { priceChangeThresholdPct: 3, baseline: false });
    expect(ctx.db.events({ types: ["removed"] })).toHaveLength(0);
    expect(ctx.db.products(store.id)).toHaveLength(40);
  });

  it("does not compare a price by card with a price for everyone", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "ozon");
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 390, { priceFor: "card" })], { priceChangeThresholdPct: 3, baseline: true });
    expect(diffCatalog(ctx.db, store, [snap("a", "Коврик", 450, { priceFor: "all" })], { priceChangeThresholdPct: 3, baseline: false })).toBe(0);
  });

  it("reports one event when the price and the crossed-out price rise together", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 400, { compareAt: 800 })], { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 500, { compareAt: 1000 })], { priceChangeThresholdPct: 3, baseline: false });
    expect(ctx.db.events().map((e) => e.type)).toEqual(["price_rise"]);
  });

  it("keeps the last known price when the marketplace did not answer", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "ozon");
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 390)], { priceChangeThresholdPct: 3, baseline: true });
    const unknown = { ...snap("a", "Коврик", 0), price: null, available: null };
    expect(diffCatalog(ctx.db, store, [unknown], { priceChangeThresholdPct: 3, baseline: false })).toBe(0);
    expect(ctx.db.products(store.id)[0]).toMatchObject({ price: 390, available: true });
  });

  it.each([
    [1000, ["back_in_stock", "out_of_stock"]],
    [700, ["back_in_stock", "out_of_stock", "price_drop"]],
    [1300, ["back_in_stock", "out_of_stock", "price_rise"]],
  ])("compares a product that sold out and came back at %i with its last known price", (price, types) => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const t = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 1000, { compareAt: 2000 })], { ...opts, baseline: true, ts: t(3) });
    diffCatalog(ctx.db, store, [{ ...snap("a", "Коврик", 0), price: null, compareAt: null, available: false }], { ...opts, ts: t(2) });
    diffCatalog(ctx.db, store, [snap("a", "Коврик", price, { compareAt: 2000 })], { ...opts, ts: t(1) });
    expect(ctx.db.events().map((e) => e.type).sort()).toEqual(types);
  });

  it("does not take a crossed-out price that was not read once for a new one", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    for (const [i, compareAt] of [2000, undefined, 2000].entries()) diffCatalog(ctx.db, store, [snap("a", "Коврик", 1000, { compareAt })], { ...opts, baseline: i === 0 });
    expect(ctx.db.events()).toHaveLength(0);
  });

  it("does not say a price was raised when it may be a cheap size that sold out", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    diffCatalog(ctx.db, store, [snap("a", "Кроссовки", 1000, { priceFrom: true })], { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, store, [snap("a", "Кроссовки", 1300)], { priceChangeThresholdPct: 3, baseline: false });
    const [e] = ctx.db.events();
    expect(e.detail.phrase).toBe("Rival: минимальная цена «Кроссовки» стала выше");
    expect(e.title.replace(/\s/g, " ")).toBe("Rival: минимальная цена «Кроссовки» теперь 1 300 ₽, была 1 000 ₽. Возможно, закончился дешёвый размер");
    expect(findCandidates(ctx)).toHaveLength(0);
  });

  describe("a price cut", () => {
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    const t = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
    const soldOut = () => [snap("a", "Лежанка", 0, { price: null, available: false })];
    const cuts = () => ctx.db.events({ types: ["price_drop"] }).map((e) => [e.detail.to, e.status]);
    let store: Store;
    beforeEach(() => {
      store = ctx.db.addStore("Rival", "https://rival.example", "wb");
      diffCatalog(ctx.db, store, [snap("a", "Лежанка", 1000)], { ...opts, baseline: true, ts: t(9) });
      diffCatalog(ctx.db, store, [snap("a", "Лежанка", 800)], { ...opts, ts: t(8) });
      expect(cuts()).toEqual([[800, "new"]]);
    });

    it.each([
      ["the price rises", () => [snap("a", "Лежанка", 950)], [[800, "outdated"]]],
      ["the price falls again", () => [snap("a", "Лежанка", 700)], [[700, "new"], [800, "outdated"]]],
      ["it sells out", soldOut, [[800, "outdated"]]],
      ["its card is gone", () => [], [[800, "outdated"]]],
      ["the price moves less than is worth reporting", () => [snap("a", "Лежанка", 810)], [[800, "new"]]],
    ])("when %s", (_case, snaps, after) => {
      diffCatalog(ctx.db, store, snaps(), { ...opts, ts: t(7) });
      expect(cuts()).toEqual(after);
    });

    it("waits again when the product returns at the same price", () => {
      diffCatalog(ctx.db, store, soldOut(), { ...opts, ts: t(7) });
      diffCatalog(ctx.db, store, [snap("a", "Лежанка", 800)], { ...opts, ts: t(6) });
      expect(cuts()).toEqual([[800, "new"]]);
    });

    it("stays as the seller left it", () => {
      ctx.db.setEventStatus(ctx.db.events({ types: ["price_drop"] })[0].id, "done");
      diffCatalog(ctx.db, store, soldOut(), { ...opts, ts: t(7) });
      expect(cuts()).toEqual([[800, "done"]]);
    });

    it("does not lead the brief when it no longer holds", async () => {
      diffCatalog(ctx.db, store, soldOut(), { ...opts, ts: t(7) });
      await runBrief(ctx, "1970-01-01T00:00:00Z");
      expect(ctx.db.events({ types: ["brief"] })[0].title).toBe("Действующих снижений цен нет");
    });
  });

  it("reports removed products", () => {
    const store = ctx.db.addStore("Rival", "https://rival.example", "wb");
    diffCatalog(ctx.db, store, [snap("a", "A", 10), snap("b", "B", 10)], { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, store, [snap("a", "A", 10)], { priceChangeThresholdPct: 3, baseline: false });
    expect(ctx.db.events({ types: ["removed"] })).toHaveLength(1);
    expect(ctx.db.products(store.id)).toHaveLength(1);
  });
});

describe("Scout", () => {
  it("groups thousands of products quickly", () => {
    const words = ["charger", "cable", "stand", "case", "hub", "mount", "wallet", "band", "dock", "pad"];
    for (let s2 = 0; s2 < 4; s2++) {
      const st = ctx.db.addStore(`S${s2}`, `https://s${s2}.example`, "wb");
      const list = Array.from({ length: 1500 }, (_, i) =>
        snap(`${s2}-${i}`, `${words[i % 10]} model${i} ${words[(i * 7) % 10]} series${i % 97}`, 10 + (i % 50)),
      );
      diffCatalog(ctx.db, st, list, { priceChangeThresholdPct: 3, baseline: true });
    }
    const t0 = Date.now();
    findCandidates(ctx);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("matches the same product across stores by title", () => {
    expect(similarity(tokens("Pet Water Fountain 2L Stainless"), tokens("Stainless Steel Pet Water Fountain"))).toBeGreaterThanOrEqual(0.5);
    expect(similarity(tokens("Pet Water Fountain"), tokens("Dog Harness"))).toBe(0);
  });

  it("matches Russian titles and does not match unrelated ones", () => {
    expect(similarity(tokens("Поилка-фонтан для кошек, нержавеющая сталь, 2 л"), tokens("Поилка фонтан из нержавеющей стали для кошки"))).toBeGreaterThanOrEqual(0.5);
    expect(similarity(tokens("Зарядный провод"), tokens("ЗАРЯДНЫЕ ПРОВОДА"))).toBe(1);
    expect(similarity(tokens("Поилка для кошек"), tokens("Шлейка для собак"))).toBe(0);
  });

  it.each([
    ["range", [["А", 1990], ["Б", 2790]], "Цены от 1 990 ₽ до 2 790 ₽. Дешевле всего: А 1 990 ₽."],
    ["equal prices", [["А", 990], ["Б", 990]], "Цена у всех одна: 990 ₽."],
    ["two cheapest", [["А", 990], ["Б", 990], ["В", 1100]], "Цены от 990 ₽ до 1 100 ₽. Дешевле всего: А 990 ₽, Б 990 ₽."],
    ["card only", [["А", 990, "card"], ["Б", 1100, "card"]], "Цены по карте от 990 ₽ до 1 100 ₽. Дешевле всего: А 990 ₽ по карте."],
    ["mixed kinds", [["А", 1990], ["Б", 2790], ["В", 1900, "card"]], "Среди цен без карты самая низкая: А 1 990 ₽. У магазина В видна только цена по карте."],
    ["one on sale", [["А", 5290, "card"], ["Б", null]], "Товар есть у 2 магазинов, но купить сейчас можно только у одного: А 5 290 ₽ по карте. У второго его нет в продаже."],
    ["none on sale", [["А", null], ["Б", null]], "Сейчас товар ни у кого из них не купить."],
  ] as [string, [string, number | null, ("all" | "card")?][], string][])("says what the prices of the stores show: %s", (_case, offers, why) => {
    for (const [i, [name, price, priceFor = "all"]] of offers.entries()) {
      const store = ctx.db.addStore(name, `https://${i}.example`, "wb");
      diffCatalog(ctx.db, store, [snap(String(i), "Поилка для кошек", price ?? 0, { price, priceFor, available: price != null })], { priceChangeThresholdPct: 3, baseline: true });
    }
    expect(findCandidates(ctx)[0].why.replace(/\s/g, " ")).toBe(why);
  });

  it("says when only one competitor has the product", () => {
    const store = ctx.db.addStore("А", "https://a.example", "wb");
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    diffCatalog(ctx.db, store, [snap("1", "Поилка для кошек", 900)], { ...opts, baseline: true });
    diffCatalog(ctx.db, store, [snap("1", "Поилка для кошек", 1000)], opts);
    expect(findCandidates(ctx)[0].why.replace(/\s/g, " ")).toBe("Пока этот товар только у одного конкурента: А 1 000 ₽.");
  });

  it("does not compare a price by card with a price for everyone", () => {
    const ozon = ctx.db.addStore("О", "https://a.example", "ozon");
    const wb = ctx.db.addStore("В", "https://b.example", "wb");
    diffCatalog(ctx.db, ozon, [snap("1", "Поилка для кошек", 950, { priceFor: "card" })], { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, wb, [snap("2", "Поилка для кошек", 1000, { priceFor: "all" })], { priceChangeThresholdPct: 3, baseline: true });
    const [c] = findCandidates(ctx);
    expect(c.why.replace(/\s/g, " ")).toBe("Цена без карты известна одна: В 1 000 ₽. У магазина О видна только цена по карте.");
    expect(c.offers.map((o) => o.replace(/\s/g, " "))).toEqual(["О 950 ₽ по карте", "В 1 000 ₽"]);
  });

  it("ranks products several competitors sell, and writes opportunities without a brain", async () => {
    const a = ctx.db.addStore("A", "https://a.example", "wb");
    const b = ctx.db.addStore("B", "https://b.example", "wb");
    diffCatalog(ctx.db, a, [snap("1", "Pet Water Fountain 2L", 40), snap("2", "Rope Toy", 9)], { priceChangeThresholdPct: 3, baseline: true });
    diffCatalog(ctx.db, b, [snap("3", "Pet Water Fountain 2L Quiet", 37)], { priceChangeThresholdPct: 3, baseline: true });
    const c = findCandidates(ctx);
    expect(c[0].stores).toEqual(["A", "B"]);
    const c2 = ctx.db.addStore("C", "https://c.example", "wb");
    diffCatalog(ctx.db, c2, [snap("4", "Pet Water Fountain 2L Smart Wifi", 189)], { priceChangeThresholdPct: 3, baseline: true });
    expect(findCandidates(ctx)[0].offers).toHaveLength(2); // the 189 one is a different product tier
    const r = await runScout(ctx);
    expect(r.events).toBe(1);
    expect((await runScout(ctx)).events).toBe(0); // same group is not announced twice
  });
});

describe("Brief and planner", () => {
  it("writes a plain brief that leads with the most urgent thing", async () => {
    const store = ctx.db.addStore("Соперник", "https://rival.example", "wb");
    const opts = { priceChangeThresholdPct: 3, baseline: false };
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 390), snap("b", "Поилка", 2490)], { ...opts, baseline: true });
    diffCatalog(ctx.db, store, [snap("a", "Коврик", 390, { available: false }), snap("b", "Поилка", 1990)], opts);
    await runBrief(ctx, "1970-01-01T00:00:00Z");
    const brief = ctx.db.events({ types: ["brief"] })[0];
    expect(brief.title.replace(/\s/g, " ")).toBe("Соперник снизил цену на «Поилка»: 1 990 ₽ вместо 2 490 ₽");
  });

  it("gives a competitor price cut a comparison step and counts in Russian", () => {
    const top = [{ type: "price_drop" as const, title: "Соперник снизил цену" }];
    const text = plainBrief({ opportunity: 3, out_of_stock: 4, price_rise: 1, price_drop: 1 }, top, "2026-12-26T12:00:00Z");
    expect(text.replace(/\u00a0/g, " ")).toContain("С 26 декабря: 1 снижение цены, 4 товара закончились, 1 повышение. И 3 идеи.");
    expect(text).toMatch(/Сравните свою цену/);
  });

  it("plans a spy run for unchecked stores", () => {
    ctx.db.addStore("A", "https://a.example", "wb");
    expect(planNext(ctx).map((a) => a.kind)).toContain("spy");
  });
});
