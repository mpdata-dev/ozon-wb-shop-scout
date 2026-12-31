#!/usr/bin/env node
/** Command line. Run without arguments for the list of commands. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { runBrief } from "./agents/brief.js";
import type { AgentContext } from "./agents/context.js";
import { cycle } from "./agents/planner.js";
import { runScout } from "./agents/scout.js";
import { Brain, hasClaudeCli } from "./brain.js";
import { DEFAULT_SETTINGS, loadKey, MIN_CHECK_MINUTES, loadSettings, saveSettings, scoutHome, type Settings } from "./config.js";
import { DEMO_NICHE, demoDbPath, seedDemo } from "./demo.js";
import { KEY_URL } from "./http.js";
import { api, claimLock, findRunningServer, listening } from "./instance.js";
import type { Store } from "./models.js";
import { startServer } from "./server.js";
import { addStore, checkAllCredits, type Estimate, estimateStores, makeContext, type StoreInput } from "./services.js";
import { count, money } from "./text.js";
import { RUN, VERSION } from "./version.js";

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  amber: (s: string) => `\x1b[38;5;214m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
};

const BANNER = `${c.amber("  ⟋⟍  Разведчик магазинов")} ${c.dim(`v${VERSION}`)}
${c.dim("  Ozon и Wildberries: кто сменил цену, что закончилось, что появилось")}`;

const HELP = `${BANNER}

${c.bold("Запуск")}  ${RUN} <команда>

${c.bold("С чего начать")}
  demo                         Пример без ключа
  run                          Панель и проверки по расписанию (http://localhost:5555)
  setup                        Настройка по шагам в терминале

${c.bold("Магазины")}
  add-store <ссылка> [--limit N] [--name Имя] [--own] [--yes]
                               Следить за магазином. Сначала покажет расход кредитов и спросит согласие
                               --limit  сколько товаров смотреть, --own  это ваш магазин, --yes  не спрашивать
  stores                       Список магазинов
  remove-store <номер>         Больше не следить

${c.bold("Проверки")}
  check                        Проверить всё сейчас
  scout                        Найти товары, к которым стоит присмотреться
  brief                        Написать сводку
  dashboard                    Открыть панель без проверок

${c.bold("Прочее")}
  config [ключ=значение ...]   Показать или поменять настройки (--yes  не спрашивать о расходе)
  doctor                       Всё ли готово к работе
  help                         Этот список

Данные лежат в ${c.dim(scoutHome())} (другую папку задаёт SHOP_SCOUT_HOME).
Ключ MPData: переменная MPDATA_API_KEY или поле в панели.`;

type Flags = Record<string, string | boolean>;

const SWITCHES = new Set(["own", "yes", "no-open"]);

function parse(argv: string[]): { cmd: string; args: string[]; flags: Flags } {
  const [cmd = "help", ...rest] = argv;
  const args: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (!SWITCHES.has(k) && rest[i + 1] && !rest[i + 1].startsWith("--")) flags[k] = rest[++i];
      else flags[k] = true;
    } else args.push(a);
  }
  return { cmd, args, flags };
}

const num = (v: string | boolean | undefined): number | undefined =>
  v === undefined || typeof v === "boolean" ? undefined : Number(String(v).replace(",", "."));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  // No browser available? The URL is printed anyway.
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

async function main() {
  const { cmd, args, flags } = parse(process.argv.slice(2));
  const settings = loadSettings();
  const port = num(flags.port) ?? settings.port;

  switch (cmd) {
    case "demo": {
      console.log(BANNER + "\n");
      console.log("Готовим пример…");
      await seedDemo();
      const ctx = makeContext({ dbPath: demoDbPath(), settings: { ...settings, niche: DEMO_NICHE, brain: "off" } });
      let demoPort = port;
      for (;;) {
        try {
          await listening(startServer(ctx, { port: demoPort, demo: true }), demoPort);
          break;
        } catch (e) {
          if (demoPort - port >= 10) throw e;
          demoPort++;
        }
      }
      const url = `http://localhost:${demoPort}`;
      console.log(`\n${c.green("✓")} Пример открыт: ${c.bold(url)}  ${c.dim("(остановить: Ctrl+C)")}`);
      console.log(c.dim(`  Чтобы смотреть настоящие магазины: ${RUN} run`));
      if (!flags["no-open"]) openBrowser(url);
      return;
    }

    case "setup":
      return setup(settings);

    case "add-store": {
      if (!args[0]) throw new Error("Нужна ссылка на магазин: add-store <ссылка> [--limit N]");
      const input: StoreInput = { url: args[0], name: flags.name as string | undefined, kind: flags.own ? "own" : "competitor", limit: num(flags.limit) };
      const live = await findRunningServer();
      const ctx = makeContext({ settings });
      printEstimate(live ? await api(live.url, "/api/estimate", { stores: [input] }) : estimateStores(ctx, [input]));
      if (!flags.yes && !(await confirm("Следить за этим магазином?"))) return console.log("Магазин не добавили, кредиты не потрачены.");
      const s: Store = live ? await api(live.url, "/api/stores", input) : await addStore(ctx, input);
      console.log(`${c.green("✓")} Следим за магазином ${c.bold(s.name)} ${c.dim(s.url)}`);
      console.log(c.dim("  Первая проверка запомнит товары, изменения покажут следующие."));
      return;
    }

    case "remove-store": {
      await refuseIfRunning();
      const ctx = makeContext({ settings });
      const s = ctx.db.store(Number(args[0]));
      if (!s) throw new Error("Нет магазина с таким номером. Номера показывает команда stores.");
      ctx.db.removeStore(s.id);
      console.log(`${c.green("✓")} Больше не следим за магазином ${s.name}`);
      return;
    }

    case "stores": {
      const ctx = makeContext({ settings });
      const stores = ctx.db.stores();
      if (!stores.length) return console.log("Магазинов пока нет. Добавьте первый: add-store <ссылка>");
      for (const s of stores) {
        const st = ctx.db.storeStats(s.id);
        console.log(`${String(s.id).padStart(4)}  ${c.bold(s.name.padEnd(24))} ${count(st.productCount, "товар", "товара", "товаров").padStart(13)}, в среднем ${money(st.avgPrice == null ? null : Math.round(st.avgPrice))}  ${c.dim(s.lastChecked ? `проверен ${new Date(s.lastChecked).toLocaleString("ru-RU")}` : "ещё не проверяли")}${s.lastError ? c.red(`  ${s.lastError}`) : ""}`);
      }
      return;
    }

    case "check": {
      const live = await findRunningServer();
      if (live) {
        console.log(`Программа уже работает: ${live.url}. Просим её проверить всё сейчас…`);
        const r = await api(live.url, "/api/run", {});
        if (!r.ok && !r.running) throw new Error(r.message);
        for (;;) {
          await new Promise((res) => setTimeout(res, 2000));
          const o = await api(live.url, "/api/overview");
          if (o.running) continue;
          return reportCheck(o.failedStores.length, o.failedStores.map((s: any) => `${s.name}: ${s.error}`).join("; "), `Изменения смотрите здесь: ${live.url}`);
        }
      }
      const ctx = makeContext({ settings });
      if (!ctx.db.stores().length) throw new Error("Проверять нечего. Сначала добавьте магазин: add-store <ссылка>");
      console.log(`${BANNER}\n${c.dim(`Сводку пишет: ${ctx.brain.describe()}. Проверка возьмёт около ${count(checkAllCredits(ctx), "кредита", "кредитов", "кредитов")} MPData`)}\n`);
      await cycle(ctx, true);
      return reportCheck(ctx.db.stores().filter((s) => s.lastError).length, "причины выше", `Изменения смотрите в панели: ${RUN} run`);
    }

    case "scout": {
      await refuseIfRunning();
      const ctx = makeContext({ settings });
      const r = await runScout(ctx);
      ctx.db.logRun("scout", "искать идеи товаров", r.summary);
      console.log(r.summary);
      if (!r.events) return;
      for (const e of ctx.db.events({ types: ["opportunity"], limit: r.events })) {
        console.log(`\n${c.amber("◆")} ${c.bold(e.title)}\n  ${e.detail.why}\n  ${c.dim("→ " + e.detail.action)}`);
      }
      return;
    }

    case "brief": {
      await refuseIfRunning();
      const ctx = makeContext({ settings });
      const r = await runBrief(ctx);
      ctx.db.logRun("brief", "написать сводку", r.summary);
      const b = ctx.db.events({ types: ["brief"], limit: 1 })[0];
      console.log(r.events && b ? String(b.detail.markdown) : r.summary);
      return;
    }

    case "run":
    case "dashboard": {
      const live = await findRunningServer();
      if (live) {
        console.log(`${BANNER}\n\n${c.green("✓")} Программа уже работает: ${c.bold(live.url)}`);
        console.log(c.dim("  Открываем её. Чтобы перезапустить, закройте то окно терминала."));
        if (!flags["no-open"]) openBrowser(live.url);
        return;
      }
      const logs: string[] = [];
      const log = (s: string) => {
        const line = `${new Date().toLocaleTimeString("ru-RU")}  ${s}`;
        logs.push(line);
        console.log(line);
      };
      const ctx = makeContext({ settings, log });
      await listening(startServer(ctx, { port, logs }), port);
      claimLock(port);
      const url = `http://localhost:${port}`;
      console.log(`${BANNER}\n\n${c.green("✓")} Панель открыта: ${c.bold(url)}`);
      console.log(c.dim(`  Сводку пишет: ${ctx.brain.describe()}. Данные: ${scoutHome()}. Не закрывайте это окно, пока нужны проверки.`));
      if (!flags["no-open"]) openBrowser(url);
      if (cmd === "dashboard") return;
      const tick = async () => {
        try {
          await cycle(ctx);
        } catch (e) {
          log(`✗ ${message(e)}`);
        }
      };
      await tick();
      setInterval(tick, 60_000);
      return;
    }

    case "config":
      return config(settings, args, !!flags.yes);

    case "doctor": {
      const major = Number(process.versions.node.split(".")[0]);
      const ok = (b: boolean) => (b ? c.green("✓") : c.red("✗"));
      const cli = hasClaudeCli();
      const stores = makeContext({ settings }).db.stores().length;
      console.log(BANNER + "\n");
      console.log(`${ok(major >= 18)} Node ${process.versions.node}`);
      console.log(`${ok(!!loadKey())} Ключ MPData ${loadKey() ? "сохранён, подходит ли он, покажет первая проверка" : `не найден. Данные даёт MPData. Есть бесплатный тариф, без карты.\n  Взять ключ: ${KEY_URL}`}`);
      console.log(`${ok(cli)} Claude Code ${cli ? "найден" : "не найден. Без него сводка простая, по правилам: https://claude.com/claude-code"}`);
      console.log(`${ok(true)} Сводку пишет: ${new Brain(settings).describe()}`);
      console.log(`${ok(true)} Папка с данными: ${scoutHome()}`);
      console.log(`${ok(stores > 0)} ${count(stores, "магазин", "магазина", "магазинов")} под наблюдением`);
      return;
    }

    case "version":
    case "--version":
    case "-v":
      console.log(VERSION);
      return;

    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;

    default:
      throw new Error(`Нет команды «${cmd}». Список команд: ${RUN} help`);
  }
}

function printEstimate({ stores: [store], total }: Estimate) {
  if (store.error) throw new Error(store.error);
  console.log(`${store.text}\n${total}`);
}

function reportCheck(failed: number, reasons: string, next: string) {
  if (failed) throw new Error(`Не удалось проверить ${count(failed, "магазин", "магазина", "магазинов")}, ${reasons}`);
  console.log(`\n${c.green("✓")} Готово. ${next}`);
}

async function config(settings: Settings, pairs: string[], agreed: boolean) {
  if (!pairs.length) return console.log(JSON.stringify(settings, null, 2));
  const checkedEvery = settings.storeCheckEvery;
  for (const pair of pairs) {
    const [k, v] = pair.split("=", 2);
    if (!(k in DEFAULT_SETTINGS)) throw new Error(`Нет такой настройки: ${k}`);
    const def = (DEFAULT_SETTINGS as any)[k];
    if (v === undefined) throw new Error(`Напишите ключ=значение, например ${k}=${def}`);
    if (typeof def === "number") {
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n) || n < 0) throw new Error(`${k}: нужно число не меньше нуля`);
      if (k === "storeCheckEvery" && n < MIN_CHECK_MINUTES) {
        throw new Error(`${k} задают в минутах, не меньше ${MIN_CHECK_MINUTES}. Раз в день — это 1440. Каждая проверка тратит кредиты.`);
      }
      (settings as any)[k] = n;
    } else if (k === "brain" && !["auto", "claude-code", "api", "off"].includes(v)) {
      throw new Error("brain: выберите auto, claude-code, api или off");
    } else {
      (settings as any)[k] = v;
    }
  }
  const ctx = makeContext({ settings });
  if (settings.storeCheckEvery !== checkedEvery && !(await agreeToSchedule(ctx, checkedEvery, async () => agreed || confirm("Сохранить?")))) return console.log("Оставили как было.");
  console.log(`${c.green("✓")} Сохранили ${saveSettings(settings)}`);
  if (await findRunningServer()) console.log(c.amber("  Программа уже работает: перезапустите её, чтобы настройки подействовали."));
}

/** Says what the new check interval costs; checking more often than before also needs a "yes". */
async function agreeToSchedule(ctx: AgentContext, previous: number, agree: () => Promise<boolean>): Promise<boolean> {
  if (!ctx.db.stores().length) return true;
  console.log(estimateStores(ctx, []).total);
  return ctx.settings.storeCheckEvery > previous || agree();
}

const isYes = (answer: string) => ["да", "д", "y", "yes"].includes(answer.trim().toLowerCase());

async function refuseIfRunning() {
  const live = await findRunningServer();
  if (live) throw new Error(`Программа уже работает: ${live.url}. Сделайте это в панели или закройте её и повторите команду.`);
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("Если расход подходит, повторите команду с --yes.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} (да/нет): `);
  rl.close();
  return isYes(answer);
}

async function setup(settings: Settings) {
  await refuseIfRunning();
  if (!loadKey()) {
    throw new Error(`Нужен ключ. Данные даёт MPData. Есть бесплатный тариф, без карты.\n  1. Создайте ключ: ${KEY_URL}\n  2. Запустите ${RUN} run и вставьте его в панели или задайте переменную MPDATA_API_KEY.`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q: string, def = "") => (await rl.question(`${q}${def ? c.dim(` (${def})`) : ""}: `)).trim() || def;
  console.log(`${BANNER}\n\nОтветьте на пару вопросов. Enter оставит то, что в скобках.\n`);
  settings.niche = await ask("Что вы продаёте или хотите продавать?", settings.niche);
  const checkedEvery = settings.storeCheckEvery;
  const hours = Number(await ask("Раз в сколько часов проверять магазины?", String(checkedEvery / 60)));
  if (hours >= 1 && Number.isFinite(hours * 60)) settings.storeCheckEvery = hours * 60;

  const ctx: AgentContext = makeContext({ settings });
  if (settings.storeCheckEvery !== checkedEvery && !(await agreeToSchedule(ctx, checkedEvery, async () => isYes(await ask("Сохранить? да/нет"))))) {
    settings.storeCheckEvery = checkedEvery;
    console.log("Частоту оставили как было.");
  }
  saveSettings(settings);
  console.log(`\n${c.bold("Магазины конкурентов")} ${c.dim("(по одной ссылке, пустая строка — закончить)")}`);
  for (;;) {
    const url = await ask("  ссылка на магазин");
    if (!url) break;
    try {
      printEstimate(estimateStores(ctx, [{ url }]));
      if (!isYes(await ask("  Следить? да/нет"))) continue;
      const s = await addStore(ctx, { url });
      console.log(`  ${c.green("✓")} ${s.name}`);
    } catch (e) {
      console.log(`  ${c.red("✗")} ${message(e)}`);
    }
  }
  rl.close();
  console.log(`\n${c.green("✓")} Готово. Запустите проверки: ${c.bold(`${RUN} run`)}`);
}

main().catch((e) => {
  console.error(c.red(`✗ ${message(e)}`));
  process.exit(1);
});
