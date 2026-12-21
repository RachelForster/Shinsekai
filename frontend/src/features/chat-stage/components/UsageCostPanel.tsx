import { useEffect } from "react";

import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import { type UsageRange, useUsageCost } from "../hooks/useUsageCost";
import { UsageBalances } from "./UsageBalances";
import { UsageFeatureBreakdown } from "./UsageFeatureBreakdown";
import { UsageRowsTable } from "./UsageRowsTable";
import { formatMoney, shownCurrency, sumInCurrency } from "./usageCostFormat";

import "../styles/usage-cost.css";

type UsageCostPanelProps = {
  initialRange?: UsageRange;
  showHeading?: boolean;
};

const RANGES: UsageRange[] = ["session", "today", "all"];

/** Cost by feature and by API, in one display currency, with balances and the user's own prices. */
export function UsageCostPanel(props: UsageCostPanelProps) {
  const { t } = useI18n();
  // The standalone platform only supplies demo figures, even in a production build.
  if (isStandaloneRuntimeActive()) return <p role="status">{t("chat.usage.unsupported")}</p>;
  return <UsageCostDetails {...props} />;
}

function UsageCostDetails({ initialRange, showHeading = true }: UsageCostPanelProps) {
  const { t } = useI18n();
  const usage = useUsageCost(initialRange);
  const { summary, loadBalances } = usage;

  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  const rates = summary?.exchangeRates;
  const currency = shownCurrency(usage.currency, rates?.rates);
  const currencies = rates ? Object.keys(rates.rates) : [currency];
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
      {showHeading ? <h3 className="usage-cost__heading">{t("chat.usage.title")}</h3> : null}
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
          onChange={(event) => usage.setCurrency(event.target.value)}
          title={t("chat.usage.currency")}
          value={currency}
        >
          {currencies.map((code) => (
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

      {usage.loadFailed ? (
        <p className="usage-cost__hint" role="status">
          {t("chat.usage.loadFailed")}
        </p>
      ) : !summary ? (
        <p className="usage-cost__hint" role="status">
          {t("common.loading")}
        </p>
      ) : null}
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
        currencies={currencies}
        currency={currency}
        loading={usage.balancesLoading}
        onSavePrefilled={usage.savePrefilled}
        prefilled={usage.prefilled}
        providers={providers}
        saving={usage.saving}
      />

      {summary ? <p className="usage-cost__hint">{notes.join(" · ")}</p> : null}
    </div>
  );
}
