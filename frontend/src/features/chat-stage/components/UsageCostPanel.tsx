import { Activity, ArrowDownToLine, ArrowUpFromLine, Info, Wallet } from "lucide-react";

import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import type { UsageRange } from "../hooks/useUsageCost";
import { type UsageView, useUsageView } from "../hooks/useUsageView";
import { UsageBalances } from "./UsageBalances";
import { UsageFeatureBreakdown } from "./UsageFeatureBreakdown";
import { UsagePhoneView } from "./UsagePhoneView";
import { UsageRowsTable } from "./UsageRowsTable";
import { UsageToolbar } from "./UsageToolbar";

import "../styles/usage-cost.css";
import "../styles/usage-dashboard.css";
import "../styles/usage-controls.css";

type UsageCostPanelProps = {
  currentChat?: boolean;
  initialRange?: UsageRange;
  /** Which layout to use; by default the window's width decides. */
  phoneLayout?: boolean;
  showHeading?: boolean;
};

/** Cost by feature and by API, in one display currency, with balances and the user's own prices. */
export function UsageCostPanel(props: UsageCostPanelProps) {
  const { t } = useI18n();
  // The standalone platform only supplies demo figures, even in a production build.
  if (isStandaloneRuntimeActive()) return <p role="status">{t("chat.usage.unsupported")}</p>;
  return <UsageCostDetails {...props} />;
}

function UsageCostDetails({ initialRange, phoneLayout, showHeading = true, currentChat = false }: UsageCostPanelProps) {
  const view = useUsageView(initialRange, currentChat);
  const phoneViewport = useIsPhoneViewport();
  return (phoneLayout ?? phoneViewport) ? (
    <UsagePhoneView currentChat={currentChat} view={view} />
  ) : (
    <UsageDesktopView currentChat={currentChat} showHeading={showHeading} view={view} />
  );
}

function UsageDesktopView({
  currentChat,
  showHeading,
  view,
}: {
  currentChat: boolean;
  showHeading: boolean;
  view: UsageView;
}) {
  const { t } = useI18n();
  const { currencies, currency, figures, rates, summary } = view;
  const metrics = [
    [Wallet, t("chat.usage.total"), figures.total],
    [Activity, t("chat.usage.callCount"), figures.requests],
    [ArrowDownToLine, t("chat.usage.inputTokens"), figures.input],
    [ArrowUpFromLine, t("chat.usage.outputTokens"), figures.output],
  ] as const;
  return (
    <div className="usage-cost">
      {showHeading ? <h3 className="usage-cost__heading">{t("chat.usage.title")}</h3> : null}
      <UsageToolbar
        cast={view.cast}
        castLabel={currentChat ? (summary?.castLabel ?? "") : undefined}
        casts={view.casts}
        currencies={currencies}
        currency={currency}
        onCast={view.setCast}
        onCurrency={view.setCurrency}
        onRange={view.setRange}
        onRefresh={view.refreshPrices}
        range={view.range}
        refreshing={view.pricesRefreshing}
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
      {view.loadFailed ? (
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
          <UsageRowsTable currency={currency} onSavePrice={view.savePrice} saving={view.saving} summary={summary} />
        </>
      ) : null}

      {!currentChat && !view.cast ? (
        <UsageBalances
          balances={view.balances}
          billingUrls={summary?.billingUrls ?? {}}
          currencies={currencies}
          currency={currency}
          loading={view.balancesLoading}
          onSavePrefilled={view.savePrefilled}
          prefilled={view.prefilled}
          providers={view.providers}
          saving={view.saving}
        />
      ) : null}
      {view.saveFailed ? <p role="alert">{t("chat.usage.balance.saveFailed")}</p> : null}
      {view.priceSaveFailed ? <p role="alert">{t("chat.usage.price.saveFailed")}</p> : null}
      {summary ? (
        <p className="usage-cost__hint usage-cost__notes">
          <Info aria-hidden />
          <span>{view.notes.join(" · ")}</span>
        </p>
      ) : null}
    </div>
  );
}
