/** Actions shared by the CLI and the dashboard API. */
import { byName, parseStoreLink } from "./adapters/index.js";
import type { AgentContext } from "./agents/context.js";
import { Brain } from "./brain.js";
import { loadSettings, type Settings } from "./config.js";
import { Db } from "./db.js";
import { Fetcher } from "./http.js";
import type { Store, StoreKind } from "./models.js";
import { count } from "./text.js";

const MINUTES_A_MONTH = 30 * 24 * 60;

export function makeContext(opts: { dbPath?: string; settings?: Settings; log?: (s: string) => void } = {}): AgentContext {
  const settings = opts.settings ?? loadSettings();
  return {
    db: new Db(opts.dbPath),
    settings,
    fetcher: new Fetcher(settings.requestDelay),
    brain: new Brain(settings),
    log: opts.log ?? ((s) => console.log(s)),
  };
}

export interface StoreInput {
  url: string;
  name?: string;
  kind?: StoreKind;
  /** How many products to watch. */
  limit?: number;
}

function readInput(input: StoreInput) {
  const link = parseStoreLink(String(input.url ?? ""));
  const limit = input.limit ?? link.info.defaultLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > link.info.maxLimit) {
    throw new Error(`Сколько товаров смотреть: целое число от 1 до ${link.info.maxLimit}.`);
  }
  return { ...link, limit };
}

export async function addStore(ctx: AgentContext, input: StoreInput): Promise<Store> {
  const { info, sellerId, url, limit } = readInput(input);
  const known = ctx.db.stores().find((s) => s.url === url);
  if (known) {
    ctx.db.updateStore(known.id, { limit });
    return known;
  }
  const name = input.name || (await byName(info.name, ctx.fetcher).fetchStoreName(sellerId));
  return ctx.db.addStore(name, url, info.name, input.kind === "own" ? "own" : "competitor", limit);
}

const perCheck = (s: { platform: string; limit: number }, ctx: AgentContext) =>
  Math.ceil(s.limit / byName(s.platform, ctx.fetcher).info.productsPerCredit);

/** Credits one check of every watched store takes, about. */
export const checkAllCredits = (ctx: AgentContext) => ctx.db.stores().reduce((sum, s) => sum + perCheck(s, ctx), 0);

export interface Estimate {
  stores: { url: string; text?: string; error?: string }[];
  /** Credits in a month, with the stores already watched. */
  monthly: number;
  total: string;
}

/** After "около". */
const credits = (n: number) => count(n, "кредита", "кредитов", "кредитов");

/** What watching these stores will cost, said before anything is spent. Makes no request. */
export function estimateStores(ctx: AgentContext, inputs: StoreInput[], checkEvery = ctx.settings.storeCheckEvery): Estimate {
  const saved = new Map(ctx.db.stores().map((s) => [s.url, s]));
  /** Stores of this estimate: credits of one check, and the request for the name `addStore` will make. */
  const added = new Map<string, { check: number; name: number }>();
  const stores = inputs.map((input) => {
    try {
      const { info, url, limit } = readInput(input);
      const check = perCheck({ platform: info.name, limit }, ctx);
      const name = added.get(url)?.name ?? (input.name || saved.has(url) ? 0 : 1);
      added.set(url, { check, name });
      return { url, text: `${info.label}, до ${count(limit, "товара", "товаров", "товаров")}: первая проверка возьмёт около ${credits(check + name)} MPData, следующие около ${check}.` };
    } catch (e) {
      return { url: input.url, error: e instanceof Error ? e.message : String(e) };
    }
  });

  const watched = [...saved.values()].filter((s) => !added.has(s.url));
  const planned = [
    ...[...added].map(([url, a]) => ({ ...a, lastChecked: saved.get(url)?.lastChecked })),
    ...watched.map((s) => ({ check: perCheck(s, ctx), name: 0, lastChecked: s.lastChecked })),
  ];
  const oneRound = planned.reduce((sum, s) => sum + s.check, 0);
  const monthly = planned.reduce((sum, s) => sum + s.check * checksInAMonth(s.lastChecked, checkEvery) + s.name, 0);
  return {
    stores,
    monthly,
    total: [
      ...(added.size ? ["Если товаров в магазине меньше, меньше и расход."] : []),
      `Одна проверка всех магазинов это около ${credits(oneRound)}.`,
      `Если проверять ${howOften(checkEvery)}, это около ${credits(monthly)} в месяц${watched.length && added.size ? " вместе с магазинами, за которыми вы уже следите" : ""}.`,
      `Если товары пропадут из списка, на сверку каждого магазина уйдёт ещё до ${ctx.settings.missingCheckLimit} за проверку.`,
    ].join(" "),
  };
}

/** Whole checks of the next 30 days. As the planner: a store is due one interval after its last check, or right away. */
function checksInAMonth(lastChecked: Store["lastChecked"], every: number): number {
  const wait = lastChecked ? Math.max(0, every - (Date.now() - Date.parse(lastChecked)) / 60_000) : 0;
  return Math.max(0, Math.ceil((MINUTES_A_MONTH - wait) / every));
}

function howOften(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  if (hours === 1) return "раз в час";
  if (hours === 24) return "раз в день";
  return hours % 24 ? `раз в ${count(hours, "час", "часа", "часов")}` : `раз в ${count(hours / 24, "день", "дня", "дней")}`;
}
