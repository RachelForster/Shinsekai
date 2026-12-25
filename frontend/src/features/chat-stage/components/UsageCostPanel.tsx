import { Activity, ArrowDownToLine, ArrowUpFromLine, Info, Wallet } from "lucide-react";
import { useEffect } from "react";

import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import { type UsageRange, useUsageCost } from "../hooks/useUsageCost";
import { UsageBalances } from "./UsageBalances";
import { UsageFeatureBreakdown } from "./UsageFeatureBreakdown";
import { UsageRowsTable } from "./UsageRowsTable";
import { UsageToolbar } from "./UsageToolbar";
import { formatMoney, formatTokenCount, shownCurrency, sumInCurrency } from "./usageCostFormat";

import "../styles/usage-cost.css";
import "../styles/usage-dashboard.css";
import "../styles/usage-controls.css";

type UsageCostPanelProps = {
  currentChat?: boolean;
  initialRange?: UsageRange;
  showHeading?: boolean;
};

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
  // Nothing was used yet: that is a total of zero, not an unknown one.
  const total =
    summary && rates ? (summary.rows.length ? sumInCurrency(summary.totals, currency, rates.rates) : 0) : null;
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
    [Wallet, t("chat.usage.total"), total == null ? "—" : formatMoney(total, currency)],
    [Activity, t("chat.usage.callCount"), summary?.requests.toLocaleString() ?? "—"],
    [ArrowDownToLine, t("chat.usage.inputTokens"), count("inputTokens")],
    [ArrowUpFromLine, t("chat.usage.outputTokens"), count("outputTokens")],
  ] as const;
  return (
    <div className="usage-cost">
      {showHeading ? <h3 className="usage-cost__heading">{t("chat.usage.title")}</h3> : null}
      <UsageToolbar
        cast={usage.cast}
        castLabel={currentChat ? (summary?.castLabel ?? "") : undefined}
        casts={usage.casts}
        currencies={currencies}
        currency={currency}
        onCast={usage.setCast}
        onCurrency={usage.setCurrency}
        onRange={usage.setRange}
        onRefresh={usage.refreshPrices}
        range={usage.range}
        refreshing={usage.pricesRefreshing}
      />

      <dl className="usage-cost__metrics">
        {metrics.map(([Icon, label, value]) => (
          <div key={label}>
            <dt>
              <Icon aria-hidden className="usage-cost__metric-icon" />
              {label}
            </dt>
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
      {summary ? (
        <p className="usage-cost__hint usage-cost__notes">
          <Info aria-hidden />
          <span>{notes.join(" · ")}</span>
        </p>
      ) : null}
    </div>
  );
}
