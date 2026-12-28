/**
 * 🦅 Planner: decides the crew's next move.
 *
 * Every tick it looks at what is stale and what changed, picks the next action
 * and hands it to the right agent. Rules are cheap and predictable, so Claude's
 * time is spent on judgement (Scout, Brief), not on scheduling.
 */
import { minutesAgo } from "../db.js";
import { runBrief } from "./brief.js";
import type { AgentContext } from "./context.js";
import { runScout } from "./scout.js";
import { runSpy } from "./spy.js";

export type Action =
  | { kind: "spy"; storeId: number; label: string }
  | { kind: "scout"; label: string }
  | { kind: "brief"; label: string };

export function planNext(ctx: Pick<AgentContext, "db" | "settings">, force = false): Action[] {
  const { db, settings } = ctx;
  const actions: Action[] = [];
  if (!db.stores().length) return actions;
  for (const s of db.stores()) {
    if (force || !s.lastChecked || s.lastChecked < minutesAgo(settings.storeCheckEvery)) {
      actions.push({ kind: "spy", storeId: s.id, label: `проверить магазин ${s.name}` });
    }
  }
  const lastScout = db.lastRun("scout");
  const changedSinceScout = db.events({ since: lastScout?.ts ?? "1970", limit: 1, types: ["new_product", "price_rise", "out_of_stock", "back_in_stock"] }).length > 0;
  if (force || ((!lastScout || lastScout.ts < minutesAgo(settings.briefEvery)) && changedSinceScout)) {
    actions.push({ kind: "scout", label: "искать идеи товаров" });
  }
  const lastBrief = db.lastRun("brief");
  if (force || !lastBrief || lastBrief.ts < minutesAgo(settings.briefEvery)) {
    actions.push({ kind: "brief", label: "написать сводку" });
  }
  return actions;
}

export async function execute(ctx: AgentContext, action: Action): Promise<void> {
  ctx.log(`Решение: ${action.label}`);
  try {
    let result;
    if (action.kind === "spy") {
      const store = ctx.db.store(action.storeId);
      if (!store) return;
      result = await runSpy(ctx, store);
    } else if (action.kind === "scout") {
      result = await runScout(ctx);
    } else {
      result = await runBrief(ctx);
    }
    ctx.log(`   ✓ ${result.summary}`);
    ctx.db.logRun(action.kind, action.label, result.summary, true);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    ctx.log(`   ✗ ${msg}`);
    ctx.db.logRun(action.kind, action.label, msg, false);
  }
}

let inFlight: Promise<number> | null = null;

export const isRunning = () => inFlight !== null;

/** Run due agents. Calls made while a cycle is running wait for it instead of overlapping. */
export async function cycle(ctx: AgentContext, force = false): Promise<number> {
  while (inFlight) await inFlight.catch(() => 0);
  inFlight = runCycle(ctx, force);
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

async function runCycle(ctx: AgentContext, force: boolean): Promise<number> {
  const actions = planNext(ctx, force);
  for (const a of actions) await execute(ctx, a);
  return actions.length;
}
