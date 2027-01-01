import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentContext } from "../src/agents/context.js";
import { cycle, isRunning } from "../src/agents/planner.js";
import { Brain } from "../src/brain.js";
import { DEFAULT_SETTINGS } from "../src/config.js";
import { Db } from "../src/db.js";
import { Fetcher } from "../src/http.js";
import { listening } from "../src/instance.js";
import { seedDemo } from "../src/demo.js";
import { startServer } from "../src/server.js";

const PORT = 5691;
let server: Server;
let ctx: AgentContext;

beforeAll(async () => {
  const settings = { ...DEFAULT_SETTINGS, brain: "off" as const };
  const db = new Db(join(mkdtempSync(join(tmpdir(), "scout-srv-")), "db.json"));
  ctx = { db, settings, fetcher: new Fetcher(0, () => "test"), brain: new Brain(settings, "off"), log: () => {} };
  server = startServer(ctx, { port: PORT });
  await listening(server, PORT);
});
afterAll(() => server.close());

function call(method: string, path: string, headers: Record<string, string>, body?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: PORT, method, path, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end(body);
  });
}

const post = async (path: string, body: unknown) => (await fetch(`http://127.0.0.1:${PORT}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

describe("the first check", () => {
  it("starts once, right after the store is added", async () => {
    const calls: string[] = [];
    ctx.fetcher.json = async (path: string) => {
      calls.push(path);
      const rows = { products: [{ id: "1", title: "Кружка", price: 100, availability: "in_stock" }], products_complete: true, next_cursor: null };
      return (path.includes("/sellers/") ? { sellers: [{ name: "Магазин" }] } : rows) as any;
    };
    await post("/api/stores", { url: "wildberries.ru/seller/1418867" });
    while (isRunning()) await new Promise((r) => setTimeout(r, 5));
    await cycle(ctx);
    expect(calls).toEqual(["/v1/wb/sellers/1418867", "/v1/wb/products"]);
  });
});

describe("the check of a link before the key is asked for", () => {
  it.each([
    [{ url: "wildberries.ru/seller/1418867", limit: 6000 }, { ok: true }],
    [{ url: "wildberries.ru/seller/1418867", limit: 7000 }, { error: "Сколько товаров смотреть: целое число от 1 до 6000." }],
    [{ url: "ozon.ru/product/123456" }, { error: expect.stringContaining("нет номера продавца") }],
  ])("%j", async (input, answer) => {
    const before = ctx.db.stores().length;
    ctx.fetcher.json = async () => { throw new Error("MPData was called"); };
    expect(await post("/api/stores/validate", input)).toEqual(answer);
    expect(ctx.db.stores()).toHaveLength(before);
  });
});

describe("local dashboard server", () => {
  it("answers on localhost", async () => {
    expect(await call("GET", "/api/overview", { host: `localhost:${PORT}` })).toBe(200);
  });

  it("refuses requests addressed to another host name (DNS rebinding)", async () => {
    expect(await call("GET", "/api/overview", { host: "evil.example" })).toBe(403);
  });

  it("refuses changes that are not JSON requests (cross-site forms)", async () => {
    expect(await call("POST", "/api/run", { host: `localhost:${PORT}`, "content-type": "text/plain" }, "{}")).toBe(415);
  });

  it("explains a port that is already taken", async () => {
    const second = startServer({ db: new Db(join(mkdtempSync(join(tmpdir(), "scout-srv2-")), "db.json")), settings: DEFAULT_SETTINGS, fetcher: new Fetcher(0, () => "test"), brain: new Brain(DEFAULT_SETTINGS, "off"), log: () => {} }, { port: PORT });
    await expect(listening(second, PORT)).rejects.toThrow(/занят другой программой/);
  });
});

describe("the example", () => {
  it("shows pictures from the package, so it works without network", async () => {
    process.env.SHOP_SCOUT_HOME = mkdtempSync(join(tmpdir(), "scout-demo-"));
    const images = (await seedDemo()).products().map((p) => p.image).filter((image) => image != null);
    expect(images.length).toBeGreaterThan(20);
    for (const image of new Set(images)) expect(await call("GET", image, { host: `localhost:${PORT}` })).toBe(200);
  });

  it("gives no other files", async () => {
    expect(await call("GET", "/photos/..%2findex.html", { host: `localhost:${PORT}` })).toBe(404);
  });
});

describe("the card of a product", () => {
  it("gets the whole price history and the marketplace", async () => {
    const [{ id }] = ctx.db.products();
    const card: any = await (await fetch(`http://127.0.0.1:${PORT}/api/products/${id}`)).json();
    expect(card).toMatchObject({ title: "Кружка", storeName: "Магазин", platform: "wb", history: [{ price: 100, available: true }] });
  });
});
