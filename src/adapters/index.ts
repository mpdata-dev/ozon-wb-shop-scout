/** Adapter registry. */
import type { Fetcher } from "../http.js";
import type { Adapter, AdapterInfo } from "./base.js";
import { OzonAdapter, ozonInfo } from "./ozon.js";
import { WbAdapter, wbInfo } from "./wb.js";

type AdapterCtor = new (f: Fetcher) => Adapter;

export const ADAPTERS: { info: AdapterInfo; ctor: AdapterCtor }[] = [
  { info: ozonInfo, ctor: OzonAdapter },
  { info: wbInfo, ctor: WbAdapter },
];

export function byName(name: string, fetcher: Fetcher): Adapter {
  const hit = ADAPTERS.find((a) => a.info.name === name);
  if (!hit) throw new Error(`Неизвестная площадка: ${name}`);
  return new hit.ctor(fetcher);
}

export interface StoreLink {
  info: AdapterInfo;
  sellerId: string;
  /** One address per store, however the link was copied. */
  url: string;
}

const HOW_TO = "Откройте страницу магазина и скопируйте адрес, например ozon.ru/seller/50771 или wildberries.ru/seller/1418867";

/** Recognise a store by its link, without any request. */
export function parseStoreLink(raw: string): StoreLink {
  const text = raw.trim();
  let link: URL;
  try {
    link = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    throw new Error(`«${text}» не похоже на ссылку. ${HOW_TO}.`);
  }
  const info = ADAPTERS.find((a) => a.info.matches(link.hostname))?.info;
  if (!info) throw new Error(`${link.hostname} — не Ozon и не Wildberries. ${HOW_TO}.`);
  const sellerId = info.sellerId(link.pathname);
  if (!sellerId) throw new Error(`В ссылке нет номера продавца. ${HOW_TO}.`);
  return { info, sellerId, url: info.storeUrl(sellerId) };
}
