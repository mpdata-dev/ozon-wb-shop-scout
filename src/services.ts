/** Actions shared by the CLI and the dashboard API. */
import { byName, parseStoreLink } from "./adapters/index.js";
import type { AgentContext } from "./agents/context.js";
import { Brain } from "./brain.js";
import { loadSettings, type Settings } from "./config.js";
import { Db } from "./db.js";
import { Fetcher } from "./http.js";
import type { Store, StoreKind } from "./models.js";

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

/** Checks the link and the number of products without a request. */
export function readInput(input: StoreInput) {
  const link = parseStoreLink(String(input.url ?? ""));
  const limit = input.limit ?? link.info.defaultLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > link.info.maxLimit) {
    throw new Error(`Сколько товаров смотреть: целое число от 1 до ${link.info.maxLimit}.`);
  }
  return { ...link, limit };
}

export async function addStore(ctx: AgentContext, input: StoreInput): Promise<Store> {
  const { info, sellerId, url, limit } = readInput(input);
  const find = () => ctx.db.stores().find((s) => s.url === url);
  const name = input.name || find()?.name || (await byName(info.name, ctx.fetcher).fetchStoreName(sellerId));
  // Another add-store may have saved its store during the request. No await from here to the save.
  ctx.db.reload();
  const known = find();
  if (known) {
    ctx.db.updateStore(known.id, { limit });
    return known;
  }
  return ctx.db.addStore(name, url, info.name, input.kind === "own" ? "own" : "competitor", limit);
}
