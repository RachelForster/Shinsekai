import { describe, expect, it } from "vitest";

import {
  convertAmount,
  formatMoney,
  shownCurrency,
  sumInCurrency,
} from "../../../features/chat-stage/components/usageCostFormat";

const RATES = { USD: 1, CNY: 7, JPY: 150, HKD: 7.8 };

describe("usage cost currency helpers", () => {
  it("converts from the billing currency through USD", () => {
    expect(convertAmount(2, "USD", "CNY", RATES)).toBeCloseTo(14);
    expect(convertAmount(14, "CNY", "JPY", RATES)).toBeCloseTo(300);
    expect(convertAmount(5, "HKD", "HKD", {})).toBe(5);
    expect(convertAmount(1, "XXX", "USD", RATES)).toBeNull();
  });

  it("adds amounts billed in different currencies into one display currency", () => {
    const amounts = [
      { currency: "USD", cost: 1 },
      { currency: "CNY", cost: 7 },
    ];
    expect(sumInCurrency(amounts, "HKD", RATES)).toBeCloseTo(15.6);
    expect(sumInCurrency([], "HKD", RATES)).toBeNull();
    expect(sumInCurrency([{ currency: "XXX", cost: 1 }], "HKD", RATES)).toBeNull();
  });

  it("writes each currency with its usual decimals", () => {
    expect(formatMoney(0.0912, "USD")).toBe("$0.09");
    expect(formatMoney(1234.456, "CNY")).toBe("¥1,234.46");
    expect(formatMoney(14.68, "JPY")).toBe("JP¥15");
    expect(formatMoney(2511, "KRW")).toBe("₩2,511");
    expect(formatMoney(3, "HKD")).toBe("HK$3.00");
    expect(formatMoney(0, "CNY")).toBe("¥0.00");
    expect(formatMoney(-2.5, "CNY")).toBe("-¥2.50");
    expect(formatMoney(0.00042, "USD")).toBe("<$0.01");
    expect(formatMoney(0.2, "JPY")).toBe("<JP¥1");
  });

  it("offers only currencies the backend has a rate for", () => {
    expect(shownCurrency("HKD", RATES)).toBe("HKD");
    expect(shownCurrency("XXX", RATES)).toBe("CNY");
    expect(shownCurrency("HKD", undefined)).toBe("HKD");
  });
});
