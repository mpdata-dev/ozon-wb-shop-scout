/**
 * The client of the MPData API, shared by every adapter.
 *
 * It waits between requests and repeats only what the API asks to repeat
 * (`retry_after_seconds`); any other error will not go away by itself.
 */
import { loadKey } from "./config.js";
import { REPO_URL, VERSION } from "./version.js";

const UTM = "utm_source=github&utm_medium=referral&utm_campaign=readme&utm_content=ozon-wb-shop-scout";
export const KEY_URL = `https://app.mpdata.dev/keys?new=1&${UTM}`;
const PRICING_URL = `https://mpdata.dev/pricing/?${UTM}`;

const USER_AGENT = `ozon-wb-shop-scout/${VERSION} (+${REPO_URL})`;
/** The API reads several pages of a marketplace in one call and asks for 40 seconds. */
const TIMEOUT_MS = 45_000;
const RETRY_FOR_MS = 5 * 60_000;
const NETWORK_RETRIES = 2;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class Fetcher {
  private last = 0;
  /** Credits spent by this process, and what the account has left (null: not known yet). */
  spent = 0;
  remaining: number | null = null;
  /** The key MPData refused last. */
  private refusedKey: string | null = null;

  constructor(
    private delaySeconds = 1.5,
    private apiKey: () => string | null = loadKey,
    private baseUrl = process.env.MPDATA_BASE_URL || "https://api.mpdata.dev",
    private retryForMs = RETRY_FOR_MS,
  ) {}

  /** none, saved (not known yet whether it fits), refused */
  keyState(): "none" | "saved" | "refused" {
    const key = this.apiKey();
    return !key ? "none" : key === this.refusedKey ? "refused" : "saved";
  }

  private async wait() {
    const remaining = this.delaySeconds * 1000 - (Date.now() - this.last);
    if (remaining > 0) await sleep(remaining);
    this.last = Date.now();
  }

  async json<T = any>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const key = this.apiKey();
    if (!key) throw new ApiError("no_key", NO_KEY);
    const url = new URL(path, this.baseUrl);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));

    const deadline = Date.now() + this.retryForMs;
    let networkFailures = 0;
    for (;;) {
      await this.wait();
      let res: Response;
      let body: any;
      try {
        res = await fetch(url, {
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        body = await res.json().catch(() => null);
      } catch {
        if (networkFailures++ >= NETWORK_RETRIES) {
          throw new ApiError("network", `Нет связи с ${url.host}. Проверьте интернет и повторите.`);
        }
        await sleep(2 ** networkFailures * 1000);
        continue;
      }
      if (res.ok && body) {
        this.spent += body.meta?.credits_charged ?? 0;
        this.remaining = body.meta?.credits_remaining ?? this.remaining;
        return body as T;
      }
      if (res.status === 401) this.refusedKey = key;
      const pause = body?.retry_after_seconds;
      if (typeof pause === "number" && Date.now() + pause * 1000 <= deadline) {
        await sleep(pause * 1000);
        continue;
      }
      throw new ApiError(body?.code ?? `http_${res.status}`, explain(res, body));
    }
  }
}

const NO_KEY = `Чтобы смотреть настоящие магазины, нужен ключ. Данные даёт MPData. Есть бесплатный тариф, без карты. Взять ключ: ${KEY_URL}`;

function explain(res: Response, body: any): string {
  switch (body?.code) {
    case "unauthorized":
      return `Ключ MPData не подошёл. Проверьте, что скопировали его целиком, или создайте новый: ${KEY_URL}`;
    case "insufficient_credits":
      return `Не хватает кредитов MPData: нужно ${body.credits_required ?? "больше"}, осталось ${body.credits_remaining ?? "меньше"}. Смотрите меньше товаров или докупите кредиты: ${PRICING_URL}`;
    case "not_found":
      return "Площадка не знает такого продавца. Проверьте ссылку на магазин.";
    case "rate_limited":
      return "Слишком много запросов к MPData. Повторите через пару минут.";
    case "upstream_error":
    case "unavailable":
    case "timeout":
      return "Площадка сейчас не отвечает. Повторите позже, за этот запрос кредиты не списаны.";
    default: {
      const id = res.headers.get("x-request-id");
      return `MPData ответил ошибкой ${body?.code ?? res.status}${body?.detail ? `: ${body.detail}` : ""}${id ? ` Номер запроса для поддержки: ${id}.` : ""}`;
    }
  }
}
