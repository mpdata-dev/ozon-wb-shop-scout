/** Local dashboard server. Binds to 127.0.0.1 only: your data never leaves your machine. */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentContext } from "./agents/context.js";
import { cycle, isRunning } from "./agents/planner.js";
import { MIN_CHECK_MINUTES, saveKey, saveSettings } from "./config.js";
import { KEY_URL } from "./http.js";
import { minutesAgo } from "./db.js";
import { EVENT_TYPES, type EventStatus, type EventType } from "./models.js";
import { addStore, checkAllCredits, estimateStores, type StoreInput } from "./services.js";
import { RUN, VERSION } from "./version.js";

const here = dirname(fileURLToPath(import.meta.url));
const DASHBOARD = join(here, "..", "dashboard", "index.html");
/** Pictures of the products in the example, so that it needs no network. */
const DEMO_PHOTOS = join(here, "..", "dashboard", "photos");

export interface ServerOptions {
  port: number;
  demo?: boolean;
  logs?: string[];
}

export function startServer(ctx: AgentContext, opts: ServerOptions) {
  const logs = opts.logs ?? [];

  const routes: [string, RegExp, (m: RegExpMatchArray, body: any, url: URL) => unknown | Promise<unknown>][] = [
    ["GET", /^\/api\/overview$/, () => overview(ctx, opts)],
    ["GET", /^\/api\/events$/, (_m, _b, url) =>
      ctx.db.events({
        status: (url.searchParams.get("status") as EventStatus) || undefined,
        types: url.searchParams.get("types")?.split(",").filter(Boolean) as EventType[] | undefined,
        limit: Number(url.searchParams.get("limit") ?? 200),
      })],
    ["POST", /^\/api\/events\/(\d+)$/, (m, body) => {
      ctx.db.setEventStatus(Number(m[1]), body.status);
      return { ok: true };
    }],
    ["POST", /^\/api\/events\/bulk$/, (_m, body) => {
      for (const id of body.ids ?? []) ctx.db.setEventStatus(Number(id), body.status);
      ctx.db.save();
      return { ok: true };
    }],
    ["GET", /^\/api\/stores$/, () => ctx.db.stores().map((s) => ({ ...s, ...ctx.db.storeStats(s.id) }))],
    ["POST", /^\/api\/stores$/, async (_m, body) => guardDemo(opts) ?? addAndCheck(ctx, body)],
    ["POST", /^\/api\/estimate$/, (_m, body) => guardDemo(opts) ?? estimateStores(ctx, body.stores, body.storeCheckEvery)],
    ["POST", /^\/api\/key$/, (_m, body) => guardDemo(opts) ?? (saveKey(body.key), { ok: true })],
    ["DELETE", /^\/api\/stores\/(\d+)$/, (m) => guardDemo(opts) ?? (ctx.db.removeStore(Number(m[1])), { ok: true })],
    ["GET", /^\/api\/stores\/(\d+)\/products$/, (m) =>
      ctx.db.products(Number(m[1])).map((p) => {
        const h = ctx.db.history(p.id);
        return { ...p, history: h.slice(-30) };
      })],
    ["GET", /^\/api\/products\/(\d+)$/, (m) => {
      const product = ctx.db.product(Number(m[1]));
      if (!product) throw new Error("Этого товара больше нет в данных.");
      const store = ctx.db.store(product.storeId);
      return { ...product, storeName: store?.name, platform: store?.platform, history: ctx.db.history(product.id) };
    }],
    ["GET", /^\/api\/runs$/, () => ctx.db.runs(50)],
    ["GET", /^\/api\/logs$/, () => logs.slice(-200)],
    ["GET", /^\/api\/settings$/, () => ctx.settings],
    ["POST", /^\/api\/settings$/, (_m, body) => {
      if (opts.demo) return guardDemo(opts);
      if (typeof body.niche === "string") ctx.settings.niche = body.niche;
      if (body.storeCheckEvery >= MIN_CHECK_MINUTES) ctx.settings.storeCheckEvery = Number(body.storeCheckEvery);
      saveSettings(ctx.settings);
      return ctx.settings;
    }],
    ["POST", /^\/api\/run$/, () => {
      if (opts.demo) return guardDemo(opts);
      if (isRunning()) return { ok: false, running: true, message: "Проверка уже идёт" };
      if (!ctx.db.stores().length) return { ok: false, message: "Сначала добавьте магазин" };
      void cycle(ctx, true);
      return { ok: true };
    }],
  ];

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    // Only answer requests addressed to this machine (blocks DNS-rebinding tricks), and make
    // every change a JSON request, which browsers won't send from another site without a
    // CORS preflight we never approve. Together: other websites can't drive your dashboard.
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Панель открывается только на этом компьютере.");
    }
    if (req.method !== "GET" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      res.writeHead(415, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "Нужен запрос в формате JSON." }));
    }
    try {
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(readFileSync(DASHBOARD));
      }
      const photo = url.pathname.match(/^\/photos\/([a-z0-9-]+\.webp)$/)?.[1];
      if (req.method === "GET" && photo) {
        const picture = readFileSync(join(DEMO_PHOTOS, photo));
        res.writeHead(200, { "content-type": "image/webp" });
        return res.end(picture);
      }
      for (const [method, re, handler] of routes) {
        const m = url.pathname.match(re);
        if (m && req.method === method) {
          const body = method === "GET" ? {} : await readBody(req);
          const out = await handler(m, body, url);
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify(out));
        }
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Нет такой страницы" }));
    } catch (e) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
    }
  });
  server.listen(opts.port, "127.0.0.1");
  return server;
}

/** The seller has just agreed to the cost of the first check, so it starts at once. */
async function addAndCheck(ctx: AgentContext, input: StoreInput) {
  const store = await addStore(ctx, input);
  void cycle(ctx);
  return store;
}

function guardDemo(opts: ServerOptions) {
  if (opts.demo) throw new Error(`Это пример. Чтобы смотреть настоящие магазины, запустите: ${RUN} run`);
  return undefined;
}

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("Запрос не разобрали: это не JSON."));
      }
    });
  });
}

function overview(ctx: AgentContext, opts: ServerOptions) {
  const { db, settings } = ctx;
  const day = minutesAgo(24 * 60);
  const allEvents = db.events({ limit: 5000 });
  const latest = allEvents[0]?.ts;
  // In demo mode "today" is anchored to the newest event so the numbers look alive.
  const since = opts.demo && latest ? new Date(Date.parse(latest) - 24 * 3600_000).toISOString() : day;
  const weekAgo = new Date(Date.parse(since) - 6 * 86400_000).toISOString();
  const today = allEvents.filter((e) => e.ts >= since);
  const needsYou = allEvents.filter((e) => e.status === "new" && (e.severity === "bad" || e.severity === "warn") && e.type !== "brief");
  const series = (types: EventType[]) => {
    const out: number[] = [];
    const end = latest && opts.demo ? Date.parse(latest) : Date.now();
    for (let i = 13; i >= 0; i--) {
      const a = new Date(end - (i + 1) * 86400_000).toISOString();
      const b = new Date(end - i * 86400_000).toISOString();
      out.push(allEvents.filter((e) => types.includes(e.type) && e.ts > a && e.ts <= b).length);
    }
    return out;
  };
  const brief = db.events({ types: ["brief"], limit: 1 })[0] ?? null;
  // Today's best idea first, like on the ideas tab.
  const ideas = allEvents
    .filter((e) => e.type === "opportunity" && e.status === "new")
    .sort((a, b) => b.ts.slice(0, 10).localeCompare(a.ts.slice(0, 10)) || Number(b.detail.score ?? 0) - Number(a.detail.score ?? 0));
  return {
    version: VERSION,
    demo: !!opts.demo,
    running: isRunning(),
    brain: ctx.brain.describe(),
    brainMode: ctx.brain.mode,
    niche: settings.niche,
    key: ctx.fetcher.keyState(),
    checkCredits: checkAllCredits(ctx),
    keyUrl: KEY_URL,
    runCommand: RUN,
    creditsLeft: ctx.fetcher.remaining,
    /** The last check that succeeded. */
    lastChecked: db.stores().filter((s) => !s.lastError).map((s) => s.lastChecked ?? "").sort().at(-1) || null,
    /** Has any store been read twice? Before that there is nothing to compare with. */
    compared: db.products().some((p) => p.lastSeen > p.firstSeen),
    thresholdPct: settings.priceChangeThresholdPct,
    counts: {
      stores: db.stores().length,
      products: db.products().length,
      needsYou: needsYou.length,
      today: today.filter((e) => e.type !== "brief" && e.type !== "opportunity").length,
      priceCuts: allEvents.filter((e) => e.type === "price_drop" && e.severity === "warn" && e.ts >= weekAgo).length,
      opportunities: ideas.length,
    },
    series: {
      competitorMoves: series(["price_drop", "price_rise", "new_product", "out_of_stock", "back_in_stock", "removed"]),
      priceCuts: series(["price_drop"]),
    },
    brief,
    /** The cut in the headline of the brief no longer holds. */
    briefOutdated: allEvents.some((e) => e.id === brief?.detail.leadId && e.status === "outdated"),
    needsYou: needsYou.slice(0, 8),
    /** The rest of the last day's news: price cuts that wait for a decision are in `needsYou`. */
    moves: today.filter((e) => e.type !== "brief" && e.type !== "opportunity" && !needsYou.includes(e)).slice(0, 5),
    ideas: ideas.slice(0, 5),
    failedStores: db.stores().filter((s) => s.lastError).map((s) => ({ name: s.name, error: s.lastError })),
    runs: db.runs(8),
    eventTypes: EVENT_TYPES,
  };
}
