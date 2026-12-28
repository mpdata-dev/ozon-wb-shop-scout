/**
 * Demo mode: fills a separate database with three weeks of realistic activity
 * from fictional stores, produced by running the real Spy logic over
 * simulated catalogs. Lets anyone see the program working in seconds,
 * without a store, an API key or network access.
 */
import { join } from "node:path";
import { runBrief } from "./agents/brief.js";
import type { AgentContext } from "./agents/context.js";
import { runScout } from "./agents/scout.js";
import { diffCatalog } from "./agents/spy.js";
import { Brain } from "./brain.js";
import { DEFAULT_SETTINGS, scoutHome, type Settings } from "./config.js";
import { Db } from "./db.js";
import { Fetcher } from "./http.js";
import type { ProductSnapshot } from "./models.js";
import { count } from "./text.js";

export const DEMO_NICHE = "товары для кошек и собак";
export const demoDbPath = () => join(scoutHome(), "demo.json");

// Deterministic randomness so every demo looks the same.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

interface DemoProduct {
  id: string;
  title: string;
  price: number;
  /** A picture in dashboard/photos. */
  photo: string;
  launchDay?: number;
}

const STORES: { name: string; platform: "ozon" | "wb"; products: DemoProduct[] }[] = [
  {
    name: "Хвостолап",
    platform: "wb",
    products: [
      { id: "ps1", title: "Ошейник для собак узкий, с кольцом для адресника", price: 690, photo: "sobaka-2" },
      { id: "ps2", title: "Домик для кошки с ушками, мягкий", price: 2490, photo: "koshka-1" },
      { id: "ps3", title: "Миска-головоломка для медленного кормления", price: 590, photo: "miska" },
      { id: "ps4", title: "Ошейник для собак кожаный, латунная пряжка", price: 1190, photo: "sobaka-1" },
      { id: "ps5", title: "Лежанка для собак ортопедическая с эффектом памяти", price: 3890, photo: "lezhanka" },
      { id: "ps6", title: "Игрушка для кошек «Мышка», вязаная", price: 390, photo: "koshka-2" },
      { id: "ps7", title: "Миска складная дорожная", price: 290, photo: "miska-doroga" },
      { id: "ps8", title: "Поводок-цепочка для собак, 120 см", price: 650, photo: "sobaka-3" },
      { id: "ps9", title: "Комплекс для кошек со столбиком, два яруса", price: 4990, photo: "koshka-3", launchDay: 9 },
      { id: "ps10", title: "Лежанка-когтеточка для кошек", price: 1490, photo: "koshka-4", launchDay: 15 },
    ],
  },
  {
    name: "Мурчалкин",
    platform: "ozon",
    products: [
      { id: "tw1", title: "Мягкий домик с ушками для кошки", price: 2690, photo: "koshka-1" },
      { id: "tw2", title: "Плед для кошек и собак в клетку, 70×100", price: 890, photo: "pled-1" },
      { id: "tw3", title: "Мышка вязаная, игрушка для кошек", price: 450, photo: "koshka-2" },
      { id: "tw4", title: "Лазерная указка-игрушка для кошек", price: 790, photo: "lazer" },
      { id: "tw5", title: "Перчатка для вычёсывания шерсти", price: 350, photo: "perchatka" },
      { id: "tw6", title: "Покрывало на диван от шерсти, в клетку", price: 1290, photo: "pled-4" },
      { id: "tw7", title: "Автокормушка с таймером", price: 3990, photo: "kormushka" },
      { id: "tw8", title: "Лежанка-когтеточка для кошек, овальная", price: 1690, photo: "koshka-4" },
      { id: "tw9", title: "Комплекс для кошек со столбиком, 120 см", price: 5290, photo: "koshka-3", launchDay: 12 },
    ],
  },
  {
    name: "Гавлинк",
    platform: "wb",
    products: [
      { id: "uh1", title: "Кожаный ошейник для собак, латунная пряжка", price: 990, photo: "sobaka-1" },
      { id: "uh2", title: "Поводок для собак, цепочка 120 см", price: 590, photo: "sobaka-3" },
      { id: "uh3", title: "Накидка на сиденье автомобиля для собаки, лоскутная", price: 1890, photo: "pled-2" },
      { id: "uh4", title: "Бутылка-поилка для прогулок", price: 490, photo: "poilka" },
      { id: "uh5", title: "Плед для собак в машину, 100×150", price: 790, photo: "pled-3" },
      { id: "uh6", title: "Ортопедическая лежанка для собак", price: 3490, photo: "lezhanka" },
      { id: "uh7", title: "Домик для кошки мягкий, с ушками", price: 2290, photo: "koshka-1", launchDay: 6 },
      { id: "uh8", title: "Узкий ошейник для собак, кольцо для адресника", price: 620, photo: "sobaka-2" },
    ],
  },
];

const DAYS = 21;

export async function seedDemo(log: (s: string) => void = () => {}): Promise<Db> {
  const db = new Db(demoDbPath());
  db.reset();
  const settings: Settings = { ...DEFAULT_SETTINGS, niche: DEMO_NICHE, brain: "off" };
  const ctx: AgentContext = { db, settings, fetcher: new Fetcher(), brain: new Brain(settings, "off"), log };
  const rand = rng(42);
  const dayTs = (d: number, h = 9) => new Date(Date.now() - (DAYS - d) * 86400_000 + h * 3600_000 - 12 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");

  const stores = STORES.map((s) => ({ def: s, store: db.addStore(s.name, `demo:${s.name}`, s.platform, "competitor", 500) }));
  const state = new Map<string, { price: number; compareAt: number | null; available: boolean }>();

  for (let d = 0; d <= DAYS; d++) {
    for (const { def, store } of stores) {
      const snaps: ProductSnapshot[] = [];
      for (const p of def.products) {
        if (p.launchDay != null && d < p.launchDay) continue;
        let st = state.get(p.id) ?? { price: p.price, compareAt: null, available: true };
        if (d > 0) {
          const r = rand();
          if (r < 0.035) st = { ...st, price: Math.round(st.price * 0.085) * 10 };
          else if (r < 0.06) st = { ...st, price: Math.round(st.price * 0.112) * 10 };
          else if (r < 0.085) st = { ...st, available: !st.available };
        }
        // Scripted stories that make the demo worth reading.
        if (p.id === "tw1" && d === 7) st = { ...st, available: false };
        if (p.id === "tw1" && d === 10) st = { ...st, available: true, price: 2790 };
        if (p.id === "ps2" && d === 13) st = { ...st, available: false };
        if (p.id === "ps2" && d === 16) st = { ...st, available: true };
        if (p.id === "uh7" && d === 17) st = { ...st, price: 1990 };
        if (p.id === "tw8" && d === 18) st = { ...st, price: 1690, compareAt: 2990 };
        if (p.id === "tw8" && d === 5) st = { ...st, price: 1550 };
        if (p.id === "tw8" && d === 11) st = { ...st, price: 1690 };
        if (p.id === "ps9" && d === 19) st = { ...st, available: false };
        state.set(p.id, st);
        snaps.push({
          externalId: p.id,
          title: p.title,
          url: "",
          price: st.available ? st.price : null,
          compareAt: st.compareAt,
          priceFor: def.platform === "ozon" ? "card" : "all",
          available: st.available,
          availability: st.available ? "in_stock" : "sold_out",
          image: `/photos/${p.photo}.webp`,
        });
      }
      const events = diffCatalog(db, store, snaps, { priceChangeThresholdPct: 3, baseline: d === 0, ts: dayTs(d, 8) });
      db.updateStore(store.id, { lastChecked: dayTs(d, 8) });
      db.logRun("spy", `проверить магазин ${store.name}`, `${store.name}: проверили ${count(snaps.length, "товар", "товара", "товаров")}, ${events ? count(events, "изменение", "изменения", "изменений") : "изменений нет"}`, true, dayTs(d, 8));
    }
  }

  const ideas = await runScout(ctx);
  db.logRun("scout", "искать идеи товаров", ideas.summary, true);
  const brief = await runBrief(ctx, dayTs(DAYS - 3));
  db.logRun("brief", "написать сводку", brief.summary, true);
  db.save();
  return db;
}
