import { ChevronDown, Coins, RefreshCw, Users } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { UsageRange } from "../hooks/useUsageCost";

type UsageToolbarProps = {
  /** Set inside a chat: the panel then covers that chat's cast only and names it instead of offering a choice. */
  castLabel?: string;
  cast: string;
  casts: { key: string; label: string }[];
  onCast: (key: string) => void;
  range: UsageRange;
  onRange: (range: UsageRange) => void;
  currency: string;
  currencies: string[];
  onCurrency: (code: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
};

const RANGES: UsageRange[] = ["session", "today", "all"];

/** Whose usage, over which period, in which currency; and fetching new prices. */
export function UsageToolbar(props: UsageToolbarProps) {
  const { t } = useI18n();
  const { castLabel, cast, casts, range, currency, currencies, refreshing } = props;
  return (
    <div className="usage-cost__bar">
      {castLabel !== undefined ? (
        <strong className="usage-cost__scope">{castLabel || t("chat.usage.currentCast")}</strong>
      ) : (
        <label className="usage-cost__picker usage-cost__scope">
          <Users aria-hidden className="usage-cost__picker-icon" />
          <select
            aria-label={t("chat.usage.scope")}
            className="usage-cost__picker-select"
            onChange={(event) => props.onCast(event.target.value)}
            value={cast}
          >
            <option value="">{t("chat.usage.global")}</option>
            {casts.map((group) => (
              <option key={group.key} value={group.key}>
                {group.label}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden className="usage-cost__picker-arrow" />
        </label>
      )}
      <div className="usage-cost__tabs" role="tablist">
        {RANGES.map((item) => (
          <button
            aria-selected={range === item}
            className="usage-cost__tab"
            data-active={range === item ? "true" : "false"}
            key={item}
            onClick={() => props.onRange(item)}
            role="tab"
            type="button"
          >
            {t(`chat.usage.range.${item}`)}
          </button>
        ))}
      </div>
      <label className="usage-cost__picker usage-cost__currency-picker" title={t("chat.usage.currency")}>
        <Coins aria-hidden className="usage-cost__picker-icon" />
        <select
          aria-label={t("chat.usage.currency")}
          className="usage-cost__picker-select"
          onChange={(event) => props.onCurrency(event.target.value)}
          value={currency}
        >
          {currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="usage-cost__picker-arrow" />
      </label>
      <button
        className="usage-cost__button usage-cost__refresh"
        data-busy={refreshing ? "true" : "false"}
        disabled={refreshing}
        onClick={props.onRefresh}
        type="button"
      >
        <RefreshCw aria-hidden />
        <span>{refreshing ? t("chat.usage.prices.refreshing") : t("chat.usage.prices.refresh")}</span>
      </button>
    </div>
  );
}
