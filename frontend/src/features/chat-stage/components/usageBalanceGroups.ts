import type { UsageBalance, UsagePrefilledBalance } from "../../../shared/platform/types";
import { formatBalanceAmount } from "./usageCostFormat";
import type { UsageTranslate } from "./usageLabels";

export type UsageBalancesProps = {
  balances: UsageBalance[] | null;
  /** Provider → its own balance or billing page. */
  billingUrls: Record<string, string>;
  prefilled: UsagePrefilledBalance[];
  /** Providers seen in the usage rows; those without a reported balance can be filled in by hand. */
  providers: string[];
  /** Currencies an amount can be typed in. */
  currencies: string[];
  currency: string;
  loading: boolean;
  saving: boolean;
  onSavePrefilled: (provider: string, amount: number | null, currency: string) => Promise<boolean>;
};

export function balanceText(t: UsageTranslate, balance: UsageBalance): string {
  if (balance.status === "unsupported") return t("chat.usage.balance.unsupported");
  if (balance.status === "failed") return t("chat.usage.balance.failed");
  if (balance.unlimited && balance.remaining == null) return t("chat.usage.balance.unlimited");
  if (balance.remaining == null) return t("chat.usage.balance.unsupported");
  const value = formatBalanceAmount(balance);
  return balance.unit === "characters"
    ? t("chat.usage.balance.characters", { value })
    : t("chat.usage.balance.remaining", { value });
}

/** Sorts the providers by where their balance comes from: `known` from the provider itself, `manual` typed in. */
export function groupBalances({
  balances,
  prefilled,
  providers,
}: Pick<UsageBalancesProps, "balances" | "prefilled" | "providers">) {
  const prefilledProviders = new Set(prefilled.map((item) => item.provider));
  const reported = (balances ?? []).filter((item) => !prefilledProviders.has(item.provider));
  // A provider whose balance the API reports needs no estimate; everything else is filled in by hand.
  const queryable = new Set(
    (balances ?? [])
      .filter((item) => item.status === "ok" && (item.remaining != null || item.unlimited))
      .map((item) => item.provider),
  );
  return {
    known: reported.filter((item) => queryable.has(item.provider)),
    manual: [
      ...new Set([...prefilledProviders, ...(balances ?? []).map((item) => item.provider), ...providers]),
    ].filter((name) => !queryable.has(name)),
    unknown: reported.filter((item) => !queryable.has(item.provider)),
  };
}
