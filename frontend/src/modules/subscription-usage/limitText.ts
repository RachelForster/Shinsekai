import type { AccountBalance, SubscriptionMessageKey, SubscriptionTranslate, UsageLimit } from "./contracts";

const DAY = 86_400_000;
const MONTH_MINUTES = 43_200;

const NAMED_PERIODS: Readonly<Record<number, SubscriptionMessageKey>> = {
  1440: "subscription.limit.day",
  10080: "subscription.limit.week",
  [MONTH_MINUTES]: "subscription.limit.month",
};

export function percentText(used: number, locale: string): string {
  if (used > 0 && used < 0.05) return "<0.1%";
  if (used < 100 && used > 99.95) return ">99.9%";
  return `${used.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
}

/** "Gemini Models" is "Gemini" beside a period. */
export function groupName(group: string): string {
  return group.replace(/\s+models$/i, "");
}

export function limitName(limit: UsageLimit, t: SubscriptionTranslate): string {
  const { group, minutes, scope } = limit;
  const named = NAMED_PERIODS[minutes];
  const period = named
    ? t(named)
    : minutes % 60 === 0
      ? t("subscription.limit.hours", { count: minutes / 60 })
      : t("subscription.limit.minutes", { count: minutes });
  const part = scope === "all" ? t("subscription.limit.allModels") : scope || groupName(group);
  return part ? `${period} · ${part}` : period;
}

export function usedText(limit: UsageLimit, t: SubscriptionTranslate, locale: string): string {
  return limit.used >= 100
    ? t("subscription.limit.exhausted")
    : t("subscription.limit.used", { percent: percentText(limit.used, locale) });
}

/** "Today 15:30", "Wed 03:00", or a date beyond a week. */
function moment(at: Date, now: number, t: SubscriptionTranslate, locale: string): string {
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", hourCycle: "h23", minute: "2-digit" });
  const midnight = (value: Date | number) => new Date(value).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(at) - midnight(now)) / DAY);
  if (days === 0) return t("subscription.reset.today", { time });
  if (days === 1) return t("subscription.reset.tomorrow", { time });
  const day =
    days > 1 && days < 7
      ? at.toLocaleDateString(locale, { weekday: "short" })
      : at.toLocaleDateString(locale, { month: "numeric", day: "numeric" });
  return `${day} ${time}`;
}

export function resetText(limit: UsageLimit, now: number, t: SubscriptionTranslate, locale: string): string {
  if (!limit.resetsAt) return "";
  const at = limit.resetsAt * 1000;
  if (at <= now) return t("subscription.reset.due");
  // A billing month ends on a day, given in UTC, not at a time.
  const time =
    limit.minutes === MONTH_MINUTES
      ? new Date(at).toLocaleDateString(locale, { day: "numeric", month: "numeric", timeZone: "UTC" })
      : moment(new Date(at), now, t, locale);
  return t("subscription.reset.at", { time });
}

export function moneyText(amount: string, currency: string, locale: string): string {
  return Number(amount).toLocaleString(locale, { currency, style: "currency" });
}

/** The spent share of all money that ever was on the account, in percent. */
export function spentShare(balance: AccountBalance): number | undefined {
  const spent = Number(balance.spent);
  const total = spent + Number(balance.amount);
  return balance.spent && total > 0 ? Math.min(100, (100 * spent) / total) : undefined;
}

export type LimitLevel = "normal" | "high" | "full";

export function limitLevel(used: number): LimitLevel {
  if (used >= 90) return "full";
  return used >= 75 ? "high" : "normal";
}

/** The window that runs out first. */
export function tightestLimit(limits: readonly UsageLimit[]): UsageLimit | undefined {
  return limits.reduce<UsageLimit | undefined>(
    (worst, item) => (worst && worst.used >= item.used ? worst : item),
    undefined,
  );
}
