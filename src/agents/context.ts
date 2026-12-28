import type { Brain } from "../brain.js";
import type { Settings } from "../config.js";
import type { Db } from "../db.js";
import type { Fetcher } from "../http.js";
import { short } from "../text.js";

export interface AgentContext {
  db: Db;
  settings: Settings;
  fetcher: Fetcher;
  brain: Brain;
  log: (line: string) => void;
}

export interface AgentResult {
  summary: string;
  events: number;
}

const OWN_PRODUCTS_IN_PROMPT = 30;

/** What the seller actually sells, so agents don't treat competitor products as theirs. */
export function sellerContext(ctx: Pick<AgentContext, "db" | "settings">): string {
  const own = ctx.db
    .stores()
    .filter((s) => s.kind === "own")
    .flatMap((s) => ctx.db.products(s.id))
    .slice(0, OWN_PRODUCTS_IN_PROMPT)
    .map((p) => short(p.title));
  return [
    `Ниша продавца: ${ctx.settings.niche || "не указана"}. Цены в рублях.`,
    own.length
      ? `Товары самого продавца: ${own.join("; ")}. Товары конкурентов не его, если явно не совпадают с этими.`
      : "Своих товаров продавец не указал. Не считай, что он продаёт товары конкурентов.",
  ].join("\n");
}
