/** A run without a terminal (cron, an agent) cannot agree to a cost by itself. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";

const cli = (args: string[]) => ["--import", "tsx", "src/cli.ts", ...args];
const envFor = (home: string) => ({ ...process.env, SHOP_SCOUT_HOME: home, MPDATA_API_KEY: "test", MPDATA_BASE_URL: "http://127.0.0.1:1" });
const run = (home: string, ...args: string[]) => spawnSync(process.execPath, cli(args), { env: envFor(home), input: "", encoding: "utf8" });

describe("without a terminal and without --yes", () => {
  it("does not change how often money is spent", () => {
    const home = mkdtempSync(join(tmpdir(), "scout-cli-"));
    new Db(join(home, "data.json")).addStore("Магазин", "https://www.ozon.ru/seller/50771/", "ozon", "competitor", 40);
    const r = run(home, "config", "storeCheckEvery=60");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--yes");
    expect(existsSync(join(home, "config.json"))).toBe(false);
  });

  it("saves rarer checks without asking", () => {
    const home = mkdtempSync(join(tmpdir(), "scout-cli-"));
    new Db(join(home, "data.json")).addStore("Магазин", "https://www.ozon.ru/seller/50771/", "ozon", "competitor", 40);
    const r = run(home, "config", "storeCheckEvery=2880");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("в месяц");
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8")).storeCheckEvery).toBe(2880);
  });

  it("does not add a store to the schedule or call the API", () => {
    const home = mkdtempSync(join(tmpdir(), "scout-cli-"));
    const r = run(home, "add-store", "ozon.ru/seller/50771");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--yes");
    expect(existsSync(join(home, "data.json"))).toBe(false);
  });
});

describe("setup", () => {
  it("keeps the old interval when the seller refuses the cost of the new one", async () => {
    const home = mkdtempSync(join(tmpdir(), "scout-cli-"));
    new Db(join(home, "data.json")).addStore("Магазин", "https://www.ozon.ru/seller/50771/", "ozon", "competitor", 40);
    // Each answer is typed when its question appears.
    const answers = [["продавать?", ""], ["магазины?", "1"], ["Сохранить?", "нет"], ["ссылка на магазин", ""]];
    const child = spawn(process.execPath, cli(["setup"]), { env: envFor(home) });
    let out = "";
    let seen = 0;
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const [question, answer] = answers[0] ?? [];
      const at = question ? out.indexOf(question, seen) : -1;
      if (at < 0) return;
      seen = at + question.length;
      answers.shift();
      child.stdin.write(`${answer}\n`);
    });
    expect(await new Promise((done) => child.on("close", done))).toBe(0);
    expect(out).toContain("в месяц");
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8")).storeCheckEvery).toBe(1440);
  });
});
