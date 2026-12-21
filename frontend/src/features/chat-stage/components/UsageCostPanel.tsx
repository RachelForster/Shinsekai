import { useEffect } from "react";

import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import { type UsageRange, useUsageCost } from "../hooks/useUsageCost";
import { UsageBalances } from "./UsageBalances";
import { UsageFeatureBreakdown } from "./UsageFeatureBreakdown";
import { UsageRowsTable } from "./UsageRowsTable";
import { formatMoney, formatTokenCount, shownCurrency, sumInCurrency } from "./usageCostFormat";

import "../styles/usage-cost.css";
import "../styles/usage-dashboard.css";

type UsageCostPanelProps = {
  currentChat?: boolean;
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

function UsageCostDetails({ initialRange, showHeading = true, currentChat = false }: UsageCostPanelProps) {
  const { t } = useI18n();
  const usage = useUsageCost(initialRange, currentChat);
  const { summary, loadBalances } = usage;

  useEffect(() => {
    if (!currentChat) void loadBalances();
  }, [currentChat, loadBalances]);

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

  const count = (key: "inputTokens" | "outputTokens") =>
    summary ? formatTokenCount(summary.rows.reduce((sum, row) => sum + row[key], 0)) : "—";
  const metrics = [
    [t("chat.usage.total"), total == null ? "—" : formatMoney(total, currency)],
    [t("chat.usage.callCount"), summary?.requests.toLocaleString() ?? "—"],
    [t("chat.usage.inputTokens"), count("inputTokens")],
    [t("chat.usage.outputTokens"), count("outputTokens")],
  ];
  return (
    <div className="usage-cost">
      {showHeading ? <h3 className="usage-cost__heading">{t("chat.usage.title")}</h3> : null}
      <div className="usage-cost__bar">
        {currentChat ? (
          <strong className="usage-cost__scope">{summary?.castLabel || t("chat.usage.currentCast")}</strong>
        ) : (
          <select
            className="usage-cost__currency usage-cost__scope"
            aria-label={t("chat.usage.scope")}
            value={usage.cast}
            onChange={(e) => usage.setCast(e.target.value)}
          >
            <option value="">{t("chat.usage.global")}</option>
            {usage.casts.map((group) => (
              <option key={group.key} value={group.key}>
                {group.label}
              </option>
            ))}
          </select>
        )}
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
        <button
          className="usage-cost__button"
          disabled={usage.pricesRefreshing}
          onClick={usage.refreshPrices}
          type="button"
        >
          {usage.pricesRefreshing ? t("chat.usage.prices.refreshing") : t("chat.usage.prices.refresh")}
        </button>
      </div>

      <dl className="usage-cost__metrics">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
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

      {!currentChat && !usage.cast ? (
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
      ) : null}
      {usage.saveFailed ? <p role="alert">{t("chat.usage.balance.saveFailed")}</p> : null}
      {summary ? <p className="usage-cost__hint">{notes.join(" · ")}</p> : null}
    </div>
  );
}
