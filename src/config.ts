/** Where the program keeps data, the seller's settings and the mpdata key. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function scoutHome(): string {
  const dir = process.env.SHOP_SCOUT_HOME || join(homedir(), ".shop-scout");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export interface Settings {
  /** What the seller sells or wants to sell. The Scout uses it to judge fit. */
  niche: string;
  /** Smallest price move worth reporting, percent. */
  priceChangeThresholdPct: number;
  /** Scheduling, in minutes. */
  storeCheckEvery: number;
  briefEvery: number;
  /** Products gone from a list that one check may look up by price, 1 credit each. */
  missingCheckLimit: number;
  /** AI brain: auto | claude-code | api | off */
  brain: "auto" | "claude-code" | "api" | "off";
  model: string;
  /** Seconds between requests. */
  requestDelay: number;
  port: number;
}

/** Each check costs credits, so nobody checks more often than this by a slip of the pen. */
export const MIN_CHECK_MINUTES = 60;

export const DEFAULT_SETTINGS: Settings = {
  niche: "",
  priceChangeThresholdPct: 3,
  storeCheckEvery: 1440,
  briefEvery: 720,
  missingCheckLimit: 12,
  brain: "auto",
  model: "",
  requestDelay: 1.5,
  port: 5555,
};

const file = () => join(scoutHome(), "config.json");

export function loadSettings(): Settings {
  if (!existsSync(file())) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(file(), "utf8")) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): string {
  writeFileSync(file(), JSON.stringify(s, null, 2));
  return file();
}

/** The key lives apart from the settings, so printing the settings never prints it. */
const keyFile = () => join(scoutHome(), "key");

export function loadKey(): string | null {
  const fromEnv = process.env.MPDATA_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  return existsSync(keyFile()) ? readFileSync(keyFile(), "utf8").trim() || null : null;
}

export function saveKey(raw: unknown): void {
  const key = String(raw ?? "").trim();
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("Это не похоже на ключ: в нём только латинские буквы, цифры и знаки, без пробелов.");
  writeFileSync(keyFile(), key, { mode: 0o600 });
}
