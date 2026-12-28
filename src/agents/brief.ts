/**
 * 📰 Brief: turns the raw events into a short "what happened and what to do" note.
 */
import type { EventType } from "../models.js";
import { count } from "../text.js";
import { type AgentContext, type AgentResult, sellerContext } from "./context.js";

/** Most useful first. */
const PRIORITY: EventType[] = ["price_drop", "opportunity", "new_product", "out_of_stock", "price_rise", "back_in_stock", "fake_discount", "removed"];

export async function runBrief(ctx: AgentContext, sinceIso?: string): Promise<AgentResult> {
  ctx.log("📰  Пишем сводку");
  const lastBrief = ctx.db.events({ types: ["brief"], limit: 1 })[0];
  const since = sinceIso ?? lastBrief?.ts ?? new Date(Date.now() - 24 * 3600_000).toISOString();
  const own = new Set(ctx.db.stores().filter((s) => s.kind === "own").map((s) => s.id));
  const events = ctx.db.events({ since, limit: 400 }).filter((e) => e.type !== "brief" && !own.has(e.storeId ?? 0));
  const failed = ctx.db.stores().filter((s) => s.lastError).map((s) => s.name);
  if (!events.length) {
    return { summary: failed.length ? `Сводки нет: не удалось проверить ${count(failed.length, "магазин", "магазина", "магазинов")}` : "Изменений пока нет, писать не о чем", events: 0 };
  }

  const counts: Partial<Record<EventType, number>> = {};
  for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  const top = events.filter((e) => e.status !== "outdated").sort((a, b) => PRIORITY.indexOf(a.type) - PRIORITY.indexOf(b.type)).slice(0, 25);

  const from = events[events.length - 1].ts;
  let markdown = plainBrief(counts, top, from, failed);
  if (ctx.brain.enabled) {
    const prompt = [
      "Ты спокойный и точный аналитик продавца на Ozon и Wildberries.",
      sellerContext(ctx),
      "Напиши по-русски сводку по событиям ниже: заголовок в одну строку, потом 3–5 коротких пунктов о главном",
      "(сначала то, что может стоить продавцу денег), потом одна строка, которая начинается с «→», с одним самым важным действием.",
      "Обычный markdown без заголовков, до 120 слов. Не выдумывай цифр, которых нет в событиях, и не называй изменения продажами.",
      failed.length ? `Не удалось проверить магазины: ${failed.join(", ")}. Обязательно скажи об этом и не утверждай, что там ничего не изменилось.` : "",
      "",
      JSON.stringify(top.map((e) => ({ type: e.type, title: e.title }))),
    ].join("\n");
    try {
      markdown = (await ctx.brain.ask(prompt)).trim();
    } catch (e) {
      ctx.log(`   Claude не ответил (${e instanceof Error ? e.message : e}), пишем простую сводку`);
    }
  }

  ctx.db.addEvent({
    type: "brief",
    severity: "info",
    title: markdown.split("\n")[0].replace(/^[#*\s]+|[*]+$/g, "").slice(0, 160),
    detail: { markdown, counts, since, leadId: top[0]?.type === "price_drop" ? top[0].id : null },
  });
  ctx.db.save();
  return { summary: `Сводка готова: ${count(events.length, "событие", "события", "событий")}`, events: 1 };
}

const PHRASES: Record<Exclude<EventType, "brief">, [string, string, string]> = {
  price_drop: ["снижение цены", "снижения цен", "снижений цен"],
  price_rise: ["повышение", "повышения", "повышений"],
  new_product: ["новый товар", "новых товара", "новых товаров"],
  out_of_stock: ["товар закончился", "товара закончились", "товаров закончилось"],
  back_in_stock: ["товар снова есть", "товара снова есть", "товаров снова есть"],
  removed: ["карточка исчезла", "карточки исчезли", "карточек исчезло"],
  fake_discount: ["скидка на бумаге", "скидки на бумаге", "скидок на бумаге"],
  opportunity: ["идея", "идеи", "идей"],
};

export function plainBrief(counts: Partial<Record<EventType, number>>, top: { type: EventType; title: string }[], from: string, failed: string[] = []): string {
  const say = (t: EventType) => count(counts[t]!, ...PHRASES[t as keyof typeof PHRASES]);
  const changes = PRIORITY.filter((t) => counts[t] && t !== "opportunity").map((t) => (t === "price_rise" && !counts.price_drop ? count(counts[t]!, "повышение цены", "повышения цен", "повышений цен") : say(t)));
  const ideas = counts.opportunity ? say("opportunity") : "";
  const day = new Date(from).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  const noCuts = counts.price_drop ? "Действующих снижений цен нет" : "Снижений цен не нашли";
  const lead = top[0]?.type === "price_drop" ? top[0] : undefined;
  const bullets = top.filter((e) => e !== lead).slice(0, 4).map((e) => `- ${e.title}`);
  return [
    lead ? lead.title : failed.length ? `${noCuts}, но проверили не все магазины` : noCuts,
    changes.length ? `С ${day}: ${changes.join(", ")}.${ideas && ` И ${ideas}.`}` : `С ${day}: ${ideas}.`,
    ...(failed.length ? [`Не удалось проверить: ${failed.join(", ")}. Что там изменилось, неизвестно.`] : []),
    ...bullets,
    lead ? "→ Сравните свою цену на такой же товар с новой ценой конкурента." : "→ Срочного нет. Посмотрите идеи товаров, когда будет время.",
  ].join("\n");
}
