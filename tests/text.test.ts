import { describe, expect, it } from "vitest";
import { count, money, pctChange, short } from "../src/text.js";

describe("pctChange", () => {
  it("handles missing values", () => {
    expect(pctChange(null, 5)).toBeNull();
    expect(pctChange(10, 12.5)).toBe(25);
  });
});

describe("Russian numbers", () => {
  it.each([
    [1, "1 товар"],
    [3, "3 товара"],
    [11, "11 товаров"],
    [21, "21 товар"],
  ])("counts %i", (n, out) => expect(count(n, "товар", "товара", "товаров")).toBe(out.replace(" ", "\u00a0")));

  it("shows rubles without empty kopecks", () => {
    expect(money(1890).replace(/\s/g, " ")).toBe("1 890 ₽");
  });

  it("cuts a long title at a word", () => {
    expect(short("Кроссовки спортивные на платформе", 25)).toBe("Кроссовки спортивные на…");
  });
});
