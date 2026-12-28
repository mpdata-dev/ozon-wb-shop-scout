/**
 * 🔭 Scout: finds products worth a look.
 *
 * Reads the signals the Spy collects across all competitors (the same product
 * showing up at several stores, sell-outs, restocks, price rises) and ranks
 * candidates. With a brain it asks Claude to judge fit with your niche and write
 * the reasoning; without one it ranks by the raw signals.
 */
import { minutesAgo } from "../db.js";
import type { Product } from "../models.js";
import { byCard, count, money, priceText, short } from "../text.js";
import { type AgentContext, type AgentResult, sellerContext } from "./context.js";

const STOP_WORDS =
  "the and for with new set pack pcs mini pro plus " +
  "для без под при или это как все набор комплект упаковка штука новый новинка мини " +
  "черный белый красный синий зеленый розовый серый голубой желтый бежевый коричневый " +
  "маленький средний большой размер цвет женский мужской детский";

/** "ё" and "й" lose their marks, as sellers write them both ways. */
const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

// ponytail: cuts common endings ("поилка" = "поилки"), not a real stemmer; take one if matches get poor.
const ENDING = /(?:ыми|ими|ого|его|ому|ему|ами|ями|ыи|ии|ои|еи|ая|яя|ое|ее|ые|ие|ых|их|ую|юю|ов|ев|ам|ям|ах|ях|ом|ем|а|я|ы|и|у|ю|о|е|ь)$/;
const stem = (word: string) => {
  const cut = word.replace(ENDING, "");
  return cut.length >= 4 ? cut : word;
};

const STOP = new Set(STOP_WORDS.split(" ").map((w) => stem(plain(w))));

export function tokens(title: string): Set<string> {
  return new Set(
    plain(title)
      .replace(/[^\p{L}\p{N} ]/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !/^\d+$/.test(t))
      .map(stem)
      .filter((t) => !STOP.has(t)),
  );
}

export function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface Candidate {
  title: string;
  score: number;
  stores: string[];
  /** What is on sale now, one line per product: "Хвостолап 2 790 ₽", "Мурчалкин 2 690 ₽ по карте". */
  offers: string[];
  /** What the prices and stock of these stores say about the product. */
  why: string;
  signals: string[];
  productIds: number[];
  image?: string | null;
}

/** Group similar products across competitors and score each group by signals. */
export function findCandidates(ctx: Pick<AgentContext, "db">, days = 14): Candidate[] {
  const { db } = ctx;
  const competitors = new Map(db.stores().filter((s) => s.kind === "competitor").map((s) => [s.id, s]));
  const products = db.products().filter((p) => competitors.has(p.storeId));
  const events = db.events({ since: minutesAgo(days * 24 * 60), limit: 5000 });

  const signalScore = new Map<number, { score: number; signals: string[] }>();
  const bump = (id: number, pts: number, why: string) => {
    const cur = signalScore.get(id) ?? { score: 0, signals: [] };
    cur.score += pts;
    if (!cur.signals.includes(why)) cur.signals.push(why);
    signalScore.set(id, cur);
  };
  for (const e of events) {
    if (e.productId == null) continue;
    if (e.type === "price_rise" && !e.detail.maybeSize) bump(e.productId, 2, "цену подняли");
    if (e.type === "out_of_stock") bump(e.productId, 2, "заканчивался");
    if (e.type === "back_in_stock") bump(e.productId, 2, "снова в продаже");
    if (e.type === "new_product") bump(e.productId, 1, "новинка магазина");
  }

  // Cluster similar titles across stores.
  const toks = new Map(products.map((p) => [p.id, tokens(p.title)]));
  // A product joins a group only if it matches every member closely and sits in a similar
  // price band, so "Поилка" (300 ₽) and "Поилка-фонтан" (3 000 ₽) don't end up together.
  const groups: Product[][] = [];
  const priceOk = (a: Product, b: Product) =>
    a.price == null || b.price == null || Math.max(a.price, b.price) / Math.max(0.01, Math.min(a.price, b.price)) <= 2.5;
  // Inverted index (token -> groups) so only groups sharing a word are compared.
  // Keeps this fast with tens of thousands of products.
  const byToken = new Map<string, Set<number>>();
  for (const p of products) {
    const pt = toks.get(p.id)!;
    const candidates = new Set<number>();
    for (const t of pt) for (const gi of byToken.get(t) ?? []) candidates.add(gi);
    let target = -1;
    for (const gi of candidates) {
      if (groups[gi].every((q) => similarity(toks.get(q.id)!, pt) >= 0.5 && priceOk(p, q))) {
        target = gi;
        break;
      }
    }
    if (target === -1) {
      target = groups.length;
      groups.push([]);
    }
    groups[target].push(p);
    for (const t of pt) {
      if (!byToken.has(t)) byToken.set(t, new Set());
      byToken.get(t)!.add(target);
    }
  }

  const out: Candidate[] = [];
  for (const g of groups) {
    const storeName = (p: Product) => competitors.get(p.storeId)!.name;
    const storeNames = unique(g.map(storeName));
    let score = 0;
    const signals: string[] = [];
    if (storeNames.length >= 2) {
      score += 3 * (storeNames.length - 1);
      signals.push(`есть у ${count(storeNames.length, "магазина", "магазинов", "магазинов")}`);
    }
    for (const p of g) {
      const s = signalScore.get(p.id);
      if (s) {
        score += s.score;
        for (const why of s.signals) if (!signals.includes(why)) signals.push(why);
      }
    }
    if (score < 2) continue;
    const onSale = g.filter((p) => p.available).sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
    out.push({
      title: short(g[0].title),
      score,
      stores: storeNames,
      offers: onSale.filter((p) => p.price != null).map((p) => offer(p, storeName)),
      why: whyInteresting(onSale, storeNames, storeName),
      signals,
      productIds: g.map((p) => p.id),
      image: g.find((p) => p.image)?.image,
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12);
}

const unique = (names: string[]) => [...new Set(names)];
const offer = (p: Product, storeName: (p: Product) => string) => `${storeName(p)} ${p.price == null ? "без цены" : priceText(p)}${byCard(p)}`;

/** `onSale` goes from the cheapest. Prices by card and for everyone are never compared with each other. */
function whyInteresting(onSale: Product[], storeNames: string[], storeName: (p: Product) => string): string {
  const list = (products: Product[]) => products.map((p) => offer(p, storeName)).join(", ");
  const selling = unique(onSale.map(storeName));

  if (storeNames.length === 1) {
    return `Пока этот товар только у одного конкурента: ${selling.length ? list(onSale) : `${storeNames[0]}, и сейчас его не купить`}.`;
  }
  if (!selling.length) return "Сейчас товар ни у кого из них не купить.";
  if (selling.length === 1) {
    return `Товар есть у ${count(storeNames.length, "магазина", "магазинов", "магазинов")}, но купить сейчас можно только у одного: ${list(onSale)}. У ${storeNames.length === 2 ? "второго" : "остальных"} его нет в продаже.`;
  }

  const priced = onSale.filter((p) => p.price != null);
  const forAll = priced.filter((p) => p.priceFor !== "card");
  const cardOnly = unique(priced.map(storeName)).filter((name) => !forAll.some((p) => storeName(p) === name));
  const cheapestOf = (products: Product[]) => list(products.filter((p) => p.price === products[0].price));
  if (priced.length < 2) return "Товар продают несколько магазинов, но цены видны не у всех.";
  if (forAll.length && forAll.length < priced.length) {
    const seen = cardOnly.length ? ` У ${cardOnly.length === 1 ? "магазина" : "магазинов"} ${cardOnly.join(", ")} видна только цена по карте.` : "";
    return `${forAll.length === 1 ? "Цена без карты известна одна" : "Среди цен без карты самая низкая"}: ${cheapestOf(forAll)}.${seen}`;
  }
  const [low, high] = [priced[0], priced[priced.length - 1]];
  if (low.price === high.price) return `Цена у всех одна: ${money(low.price)}${byCard(low)}.`;
  return `Цены${byCard(low)} от ${money(low.price)} до ${money(high.price)}. Дешевле всего: ${cheapestOf(priced)}.`;
}

interface AiOpportunity {
  title: string;
  why: string;
  action: string;
  score: number;
  candidate?: number;
}

export async function runScout(ctx: AgentContext): Promise<AgentResult> {
  ctx.log("🔭  Ищем товары, к которым стоит присмотреться");
  const ranked = findCandidates(ctx);
  if (!ranked.length) return { summary: "Идей пока нет: нужно несколько проверок магазинов", events: 0 };

  // Don't re-announce a product group that already got an opportunity this week,
  // even if Claude words the title differently (or in another language).
  const recent = ctx.db.events({ types: ["opportunity"], since: minutesAgo(7 * 24 * 60), limit: 500 });
  const recentTitles = new Set(recent.map((e) => e.title.toLowerCase()));
  const recentProducts = new Set(recent.flatMap((e) => [e.productId, ...((e.detail.productIds as number[]) ?? [])]).filter((x) => x != null));
  const alreadyAnnounced = (c: Candidate) => c.productIds.some((id) => recentProducts.has(id));
  const candidates = ranked.filter((c) => !alreadyAnnounced(c));
  if (!candidates.length) return { summary: "Новых идей нет, все уже показаны на этой неделе", events: 0 };

  let picks: AiOpportunity[];
  if (ctx.brain.enabled) {
    const prompt = [
      "Ты помогаешь продавцу на Ozon и Wildberries найти товары, к которым стоит присмотреться.",
      sellerContext(ctx),
      "Ниже группы похожих товаров у его конкурентов и что с ними происходило за 14 дней.",
      "Это наблюдения за витриной. Продаж и спроса мы не знаем: не называй их и не выдумывай цифры.",
      "Выбери не больше трёх. Будь конкретным и придирчивым: чем важно наблюдение, на какую цену ориентироваться",
      "при таком разбросе у конкурентов, один следующий шаг. Пропускай то, что не подходит к нише, и чужие бренды.",
      "Цену «по карте» не сравнивай с ценой для всех: это разные цены.",
      'Пиши по-русски, простыми словами. "title" — короткое общее название товара без бренда конкурента.',
      'Верни массив JSON: [{"candidate": <index>, "title": "...", "why": "...", "action": "...", "score": 1-10}]',
      "",
      JSON.stringify(candidates.map((c, i) => ({ index: i, title: c.title, stores: c.stores, offers: c.offers, signals: c.signals }))),
    ].join("\n");
    try {
      picks = await ctx.brain.askJson<AiOpportunity[]>(prompt);
    } catch (e) {
      ctx.log(`   Claude не ответил (${e instanceof Error ? e.message : e}), выбираем по сигналам`);
      picks = heuristicPicks(candidates);
    }
  } else {
    picks = heuristicPicks(candidates);
  }

  let added = 0;
  for (const pick of picks.slice(0, 3)) {
    const c = candidates[pick.candidate ?? 0] ?? candidates[0];
    const title = `Идея: ${pick.title}`;
    if (recentTitles.has(title.toLowerCase()) || alreadyAnnounced(c)) continue;
    ctx.db.addEvent({
      type: "opportunity",
      severity: "good",
      title,
      productId: c.productIds[0],
      detail: {
        why: pick.why,
        action: pick.action,
        score: pick.score,
        stores: c.stores,
        offers: c.offers,
        signals: c.signals,
        productIds: c.productIds,
        image: c.image ?? null,
      },
    });
    added++;
  }
  ctx.db.save();
  return { summary: `Новых идей: ${added}`, events: added };
}

function heuristicPicks(candidates: Candidate[]): AiOpportunity[] {
  return candidates.slice(0, 3).map((c, i) => ({
    candidate: i,
    title: c.title,
    why: c.why,
    action: c.offers.length ? "Посчитайте в кабинете комиссию и логистику: останется ли прибыль при таких ценах." : "Проверьте, есть ли этот товар у вашего поставщика.",
    score: Math.min(10, c.score),
  }));
}
