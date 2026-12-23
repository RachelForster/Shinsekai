import { ChartPie } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { UsageExchangeRates, UsageFeatureTotal } from "../../../shared/platform/types";
import { formatMoney, sumInCurrency } from "./usageCostFormat";
import { usageFeatureLabel } from "./usageLabels";

type UsageFeatureBreakdownProps = {
  features: UsageFeatureTotal[];
  currency: string;
  rates: UsageExchangeRates;
};

/** How much each feature cost, largest first, in the chosen display currency. */
export function UsageFeatureBreakdown({ features, currency, rates }: UsageFeatureBreakdownProps) {
  const { t } = useI18n();
  const items = features
    .map((feature) => ({ feature, amount: sumInCurrency(feature.totals, currency, rates.rates) }))
    .sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1));
  const largest = Math.max(0, ...items.map((item) => item.amount ?? 0));

  return (
    <section className="usage-cost__section">
      <h4 className="usage-cost__heading">
        <ChartPie aria-hidden />
        {t("chat.usage.features.title")}
      </h4>
      <ul className="usage-cost__features">
        {items.map(({ feature, amount }) => (
          <li className="usage-cost__feature" key={feature.feature}>
            <span className="usage-cost__feature-name">{usageFeatureLabel(t, feature.feature)}</span>
            <span className="usage-cost__feature-bar" aria-hidden="true">
              <i style={{ width: `${largest > 0 && amount ? Math.max(2, (amount / largest) * 100) : 0}%` }} />
            </span>
            <span className="usage-cost__feature-meta">{t("chat.usage.requests", { count: feature.requests })}</span>
            <strong className="usage-cost__feature-cost" data-unpriced={amount == null ? "true" : "false"}>
              {amount == null ? t("chat.usage.unpriced") : formatMoney(amount, currency)}
            </strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
