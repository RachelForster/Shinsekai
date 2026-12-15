import { useEffect } from "react";

import { useI18n } from "../../../shared/i18n";
import { type UsageRange, useUsageCost } from "../hooks/useUsageCost";
import { UsageBalances } from "./UsageBalances";
import { UsageFeatureBreakdown } from "./UsageFeatureBreakdown";
import { UsageRowsTable } from "./UsageRowsTable";
import { DISPLAY_CURRENCIES, type DisplayCurrency, formatMoney, sumInCurrency } from "./usageCostFormat";

const RANGES: UsageRange[] = ["session", "today", "all"];

/** Cost by feature and by API, in one display currency, with balances and the user's own prices. */
export function UsageCostPanel({ refreshKey }: { refreshKey: string }) {
  const { t } = useI18n();
  const usage = useUsageCost(true, refreshKey);
  const { summary, currency, loadBalances } = usage;

  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  const rates = summary?.exchangeRates;
  const total = summary && rates ? sumInCurrency(summary.totals, currency, rates.rates) : null;
  const providers = [
    ...new Set([
      ...(summary?.rows.map((row) => row.provider) ?? []),
      ...(usage.balances?.map((item) => item.provider) ?? []),
    ]),
  ];
  const time = (seconds: number) => new Date(seconds * 1000).toLocaleString();
  const notes = [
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
  ].filter(Boolean);

  return (
    <div className="usage-cost">
      <div className="usage-cost__bar">
        <div className="usage-cost__tabs" role="tablist">
          {RANGES.map((range) => (
            <button
              aria-selected={usage.range === range}
              className="usage-cost__tab"
              data-active={usage.range === range ? "true" : "false"}
              key={range}
              onClick={() => usage.setRange(range)}
              role="tab"
              type="button"
            >
              {t(`chat.usage.range.${range}`)}
            </button>
          ))}
        </div>
        <select
          aria-label={t("chat.usage.currency")}
          className="usage-cost__currency"
          onChange={(event) => usage.setCurrency(event.target.value as DisplayCurrency)}
          title={t("chat.usage.currency")}
          value={currency}
        >
          {DISPLAY_CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        <span className="usage-cost__total">
          {t("chat.usage.total")} <strong>{total == null ? "—" : formatMoney(total, currency)}</strong>
        </span>
        <button
          className="usage-cost__button"
          disabled={usage.pricesRefreshing}
          onClick={usage.refreshPrices}
          type="button"
        >
          {usage.pricesRefreshing ? t("chat.usage.prices.refreshing") : t("chat.usage.prices.refresh")}
        </button>
      </div>

      {summary && summary.rows.length === 0 ? <p className="usage-cost__hint">{t("chat.usage.empty")}</p> : null}
      {summary?.rows.length && rates ? (
        <>
          <UsageFeatureBreakdown currency={currency} features={summary.features} rates={rates} />
          <UsageRowsTable currency={currency} onSavePrice={usage.savePrice} saving={usage.saving} summary={summary} />
        </>
      ) : null}

      <UsageBalances
        balances={usage.balances}
        billingUrls={summary?.billingUrls ?? {}}
        currency={currency}
        loading={usage.balancesLoading}
        onSavePrefilled={usage.savePrefilled}
        prefilled={usage.prefilled}
        providers={providers}
        saving={usage.saving}
      />

      <p className="usage-cost__hint">{notes.join(" · ")}</p>
    </div>
  );
}
