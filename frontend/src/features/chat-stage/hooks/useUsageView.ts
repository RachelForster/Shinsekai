import { useEffect } from "react";

import { useI18n } from "../../../shared/i18n";
import { formatMoney, formatTokenCount, shownCurrency, sumInCurrency } from "../components/usageCostFormat";
import { type UsageRange, useUsageCost } from "./useUsageCost";

/** The usage panel's data together with the figures and notes both of its layouts show. */
export function useUsageView(initialRange: UsageRange | undefined, currentChat: boolean) {
  const { t } = useI18n();
  const usage = useUsageCost(initialRange, currentChat);
  const { balances, loadBalances, summary } = usage;

  useEffect(() => {
    if (!currentChat) void loadBalances();
  }, [currentChat, loadBalances]);

  const rates = summary?.exchangeRates;
  const currency = shownCurrency(usage.currency, rates?.rates);
  // Nothing was used yet: that is a total of zero, not an unknown one.
  const total =
    summary && rates ? (summary.rows.length ? sumInCurrency(summary.totals, currency, rates.rates) : 0) : null;
  const tokens = (key: "inputTokens" | "outputTokens") =>
    summary ? formatTokenCount(summary.rows.reduce((sum, row) => sum + row[key], 0)) : "—";
  const time = (seconds: number) => new Date(seconds * 1000).toLocaleString();

  return {
    ...usage,
    currencies: rates ? Object.keys(rates.rates) : [currency],
    currency,
    figures: {
      input: tokens("inputTokens"),
      output: tokens("outputTokens"),
      requests: summary?.requests.toLocaleString() ?? "—",
      total: total == null ? "—" : formatMoney(total, currency),
    },
    notes: [
      usage.pricesUnreachable
        ? t("chat.usage.prices.unreachable")
        : summary?.priceTable.fetchedAt
          ? t("chat.usage.prices.updated", { time: time(summary.priceTable.fetchedAt) })
          : t("chat.usage.prices.never"),
      rates
        ? rates.fallback
          ? t("chat.usage.rates.fallback")
          : t("chat.usage.rates.updated", { time: time(rates.fetchedAt) })
        : "",
      summary?.unpricedRequests ? t("chat.usage.unpricedCount", { count: summary.unpricedRequests }) : "",
    ].filter(Boolean),
    providers: [
      ...new Set([
        ...(summary?.rows.map((row) => row.provider) ?? []),
        ...(balances?.map((item) => item.provider) ?? []),
      ]),
    ],
    rates,
  };
}

export type UsageView = ReturnType<typeof useUsageView>;
