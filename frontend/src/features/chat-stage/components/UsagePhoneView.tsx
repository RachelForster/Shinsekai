import { RefreshCw } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { USAGE_RANGES } from "../hooks/useUsageCost";
import type { UsageView } from "../hooks/useUsageView";
import { UsagePhoneBalances } from "./UsagePhoneBalances";
import { UsagePhoneList } from "./UsagePhoneList";
import { currencyOptions, UsagePhonePicker } from "./UsagePhonePicker";
import { UsagePhoneRows } from "./UsagePhoneRows";
import { formatMoney, usageFeatureShares } from "./usageCostFormat";
import { usageFeatureLabel } from "./usageLabels";
import "../styles/usage-phone.css";
import "../styles/usage-phone-controls.css";

type UsagePhoneViewProps = { currentChat: boolean; view: UsageView };

/** The usage panel on a phone: one column of cards, with the total first and the longest list last. */
export function UsagePhoneView({ currentChat, view }: UsagePhoneViewProps) {
  const { t } = useI18n();
  const { currencies, currency, rates, summary } = view;
  const status = view.loadFailed
    ? t("chat.usage.loadFailed")
    : !summary
      ? t("common.loading")
      : summary.rows.length === 0
        ? t("chat.usage.empty")
        : "";
  return (
    <div className="usage-phone">
      <div className="usage-phone__ranges" role="tablist">
        {USAGE_RANGES.map((range) => (
          <button
            aria-selected={view.range === range}
            className="usage-phone__range"
            key={range}
            onClick={() => view.setRange(range)}
            role="tab"
            type="button"
          >
            {t(`chat.usage.range.${range}`)}
          </button>
        ))}
      </div>

      <TotalCard currentChat={currentChat} view={view} />
      {status ? (
        <p className="usage-phone__card usage-phone__status" role="status">
          {status}
        </p>
      ) : null}

      {summary?.rows.length && rates ? <FeatureCosts view={view} /> : null}
      {!currentChat && !view.cast ? (
        <UsagePhoneBalances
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
      {summary?.rows.length ? (
        <UsagePhoneRows currency={currency} onSavePrice={view.savePrice} saving={view.saving} summary={summary} />
      ) : null}

      {summary ? (
        <section className="usage-phone__card usage-phone__prices">
          <ul className="usage-phone__notes">
            {view.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          <button
            className="usage-phone__button usage-phone__refresh"
            data-busy={view.pricesRefreshing ? "true" : "false"}
            disabled={view.pricesRefreshing}
            onClick={() => void view.refreshPrices()}
            type="button"
          >
            <RefreshCw aria-hidden />
            {view.pricesRefreshing ? t("chat.usage.prices.refreshing") : t("chat.usage.prices.refresh")}
          </button>
        </section>
      ) : null}
    </div>
  );
}

/** Whose usage, in which currency, and what it came to. */
function TotalCard({ currentChat, view }: UsagePhoneViewProps) {
  const { t } = useI18n();
  const { figures, summary } = view;
  const counts = [
    [t("chat.usage.callCount"), figures.requests],
    [t("chat.usage.inputTokens"), figures.input],
    [t("chat.usage.outputTokens"), figures.output],
  ] as const;
  return (
    <section className="usage-phone__card usage-phone__total">
      <div className="usage-phone__total-bar">
        {currentChat ? (
          <strong className="usage-phone__scope">{summary?.castLabel || t("chat.usage.currentCast")}</strong>
        ) : (
          <UsagePhonePicker
            className="usage-phone__scope"
            label={t("chat.usage.scope")}
            onChange={view.setCast}
            options={[
              { label: t("chat.usage.global"), value: "" },
              ...view.casts.map((group) => ({ label: group.label, value: group.key })),
            ]}
            value={view.cast}
          />
        )}
        <UsagePhonePicker
          label={t("chat.usage.currency")}
          onChange={view.setCurrency}
          options={currencyOptions(view.currencies)}
          value={view.currency}
        />
      </div>
      <dl className="usage-phone__figures">
        <div className="usage-phone__sum">
          <dt>{t("chat.usage.total")}</dt>
          <dd>{figures.total}</dd>
        </div>
        {counts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function FeatureCosts({ view }: { view: UsageView }) {
  const { t } = useI18n();
  const { currency, rates, summary } = view;
  if (!summary || !rates) return null;
  return (
    <section className="usage-phone__section">
      <h3 className="usage-phone__title">{t("chat.usage.features.title")}</h3>
      <div className="usage-phone__card">
        <UsagePhoneList items={usageFeatureShares(summary.features, currency, rates.rates)}>
          {({ amount, feature, share }) => (
            <li className="usage-phone__feature" key={feature.feature}>
              <span className="usage-phone__name">{usageFeatureLabel(t, feature.feature)}</span>
              <span className="usage-phone__muted">{t("chat.usage.requests", { count: feature.requests })}</span>
              <strong className="usage-phone__money" data-unpriced={amount == null ? "true" : undefined}>
                {amount == null ? t("chat.usage.unpriced") : formatMoney(amount, currency)}
              </strong>
              {amount == null ? null : (
                <span aria-hidden="true" className="usage-phone__meter">
                  <i style={{ width: `${share}%` }} />
                </span>
              )}
            </li>
          )}
        </UsagePhoneList>
      </div>
    </section>
  );
}
