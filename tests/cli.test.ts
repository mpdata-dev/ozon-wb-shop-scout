/** A run without a terminal (cron, an agent) has nobody to answer a question. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";

let server: Server;
let apiUrl: string;
beforeAll(async () => {
  const seller = readFileSync(join(__dirname, "fixtures", "seller.json"));
  server = createServer((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(seller));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const cli = (args: string[]) => ["--import", "tsx", "src/cli.ts", ...args];
const envFor = (home: string) => ({ ...process.env, SHOP_SCOUT_HOME: home, MPDATA_API_KEY: "test", MPDATA_BASE_URL: apiUrl });
const newHome = () => mkdtempSync(join(tmpdir(), "scout-cli-"));
const interval = (home: string) => JSON.parse(readFileSync(join(home, "config.json"), "utf8")).storeCheckEvery;

/** Types each answer when its question appears. */
async function run(home: string, args: string[], answers: [string, string][] = []) {
  const child = spawn(process.execPath, cli(args), { env: envFor(home) });
  let out = "";
  let seen = 0;
  if (!answers.length) child.stdin.end();
  child.stdout.on("data", (chunk) => {
    out += chunk;
    const [question, answer] = answers[0] ?? [];
    const at = question ? out.indexOf(question, seen) : -1;
    if (at < 0) return;
    seen = at + question.length;
    answers.shift();
    child.stdin.write(`${answer}\n`);
  });
  const status = await new Promise((done) => child.on("close", done));
  return { status, out };
}

describe("without a terminal", () => {
  it.each([[[]], [["--yes"]]])("adds a store at once, with the options %j", async (options) => {
    const home = newHome();
    const { status, out } = await run(home, ["add-store", ...options, "ozon.ru/seller/50771"]);
    expect(status).toBe(0);
    expect(out).toContain("Следим за магазином");
    expect(out).not.toMatch(/кредит|\?/);
    expect(new Db(join(home, "data.json")).stores()).toHaveLength(1);
  });

  it.each([[[]], [["--yes"]]])("saves more frequent checks at once, with the options %j", async (options) => {
    const home = newHome();
    new Db(join(home, "data.json")).addStore("Магазин", "https://www.ozon.ru/seller/50771/", "ozon", "competitor", 40);
    const { status, out } = await run(home, ["config", "storeCheckEvery=60", ...options]);
    expect(status).toBe(0);
    expect(out).not.toMatch(/кредит|\?/);
    expect(interval(home)).toBe(60);
  });

  it("does not check more often than once an hour", () => {
    const home = newHome();
    const r = spawnSync(process.execPath, cli(["config", "storeCheckEvery=59"]), { env: envFor(home), encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("не меньше 60");
    expect(existsSync(join(home, "config.json"))).toBe(false);
  });
});

describe("setup", () => {
  it("saves the interval and adds the store without more questions", async () => {
    const home = newHome();
    const { status, out } = await run(home, ["setup"], [["продавать?", ""], ["магазины?", "1"], ["ссылка на магазин", "ozon.ru/seller/50771"], ["ссылка на магазин", ""]]);
    expect(status).toBe(0);
    expect(out).not.toMatch(/кредит|да\/нет/);
    expect(interval(home)).toBe(60);
    expect(new Db(join(home, "data.json")).stores()).toHaveLength(1);
  });
});
