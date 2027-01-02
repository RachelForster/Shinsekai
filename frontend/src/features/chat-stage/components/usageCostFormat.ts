import type { UsageBalance, UsageFeatureTotal, UsageKind, UsageMoney, UsageRow } from "../../../shared/platform/types";

/** Shown until the user picks another of the currencies the backend has a rate for. */
export const DEFAULT_DISPLAY_CURRENCY = "CNY";

const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: "¥",
  EUR: "€",
  GBP: "£",
  HKD: "HK$",
  JPY: "JP¥",
  KRW: "₩",
  SGD: "S$",
  TWD: "NT$",
  USD: "$",
};
/** Currencies written without decimals; every other one gets two. */
const WHOLE_UNIT_CURRENCIES = new Set(["JPY", "KRW", "TWD"]);

/** The currency to show: the chosen one, or the default when the backend has no rate for it. */
export function shownCurrency(chosen: string, rates: Record<string, number> | undefined): string {
  return !rates || chosen in rates ? chosen : DEFAULT_DISPLAY_CURRENCY;
}

/** `amount` of `source` currency in `target`; `null` when a rate is missing. Rates are units per USD. */
export function convertAmount(
  amount: number,
  source: string,
  target: string,
  rates: Record<string, number>,
): number | null {
  const from = (source || "USD").toUpperCase();
  const to = target.toUpperCase();
  if (from === to) return amount;
  const fromRate = from === "USD" ? 1 : rates[from];
  const toRate = to === "USD" ? 1 : rates[to];
  return fromRate && toRate ? (amount / fromRate) * toRate : null;
}

/** Sum of amounts billed in several currencies, in one display currency. */
export function sumInCurrency(amounts: UsageMoney[], target: string, rates: Record<string, number>): number | null {
  if (amounts.length === 0) return null;
  let sum = 0;
  for (const item of amounts) {
    const converted = convertAmount(item.cost, item.currency, target, rates);
    if (converted == null) return null;
    sum += converted;
  }
  return sum;
}

/** What each feature cost, largest first; `share` is the length of its bar in percent of the longest one. */
export function usageFeatureShares(features: UsageFeatureTotal[], currency: string, rates: Record<string, number>) {
  const items = features
    .map((feature) => ({ amount: sumInCurrency(feature.totals, currency, rates), feature }))
    .sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
  const largest = Math.max(0, ...items.map((item) => item.amount ?? 0));
  return items.map((item) => ({
    ...item,
    share: largest > 0 && item.amount ? Math.max(2, (item.amount / largest) * 100) : 0,
  }));
}

export function formatTokenCount(value: number): string {
  const count = Math.max(0, Math.round(value || 0));
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}m`;
  if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString("en-US");
}

/**
 * Money the way the currency is normally written: two decimals, none for yen-like ones.
 * A real cost too small to show reads "<¥0.01" instead of pretending to be zero.
 */
export function formatMoney(amount: number, currency: string): string {
  const code = (currency || "USD").toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code];
  const digits = WHOLE_UNIT_CURRENCIES.has(code) ? 0 : 2;
  const smallest = 10 ** -digits;
  const tiny = amount > 0 && amount < smallest / 2;
  const text = (tiny ? smallest : Math.abs(amount)).toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
  const money = symbol ? `${symbol}${text}` : `${text} ${code}`;
  return tiny ? `<${money}` : amount < 0 && Number(text.replaceAll(",", "")) > 0 ? `-${money}` : money;
}

export function formatBalanceAmount(balance: UsageBalance): string {
  const value = balance.remaining ?? 0;
  if (balance.unit === "characters") return formatTokenCount(value);
  return balance.unit ? formatMoney(value, balance.unit) : value.toFixed(2);
}

export function usagePriceKey(row: Pick<UsageRow, "kind" | "provider" | "model">): string {
  return `${row.kind}:${row.provider}:${row.model}`;
}

export function usageRowKey(row: UsageRow): string {
  return [row.kind, row.provider, row.model, row.tier, row.feature, row.relay ? "r" : ""].join("|");
}

/** Start of the local day, in epoch seconds. */
export function startOfToday(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
}

export function parsePriceInput(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

const KIND_ORDER: UsageKind[] = ["llm", "vision", "tts", "t2i"];

export type UsageRowGroup = {
  kind: UsageKind;
  rows: UsageRow[];
  totals: Array<{ currency: string; cost: number }>;
};

/** Rows grouped by API category, each with its own subtotal per currency. */
export function groupUsageRows(rows: UsageRow[]): UsageRowGroup[] {
  return KIND_ORDER.map((kind) => {
    const members = rows.filter((row) => row.kind === kind);
    const sums = new Map<string, number>();
    for (const row of members) {
      if (row.cost != null) sums.set(row.currency, (sums.get(row.currency) ?? 0) + row.cost);
    }
    const totals = [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([currency, cost]) => ({ currency, cost }));
    return { kind, rows: members, totals };
  }).filter((group) => group.rows.length > 0);
}
