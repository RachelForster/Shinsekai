import { ChevronDown, ExternalLink, PenLine, Trash2, Wallet } from "lucide-react";
import { useState } from "react";

import { openExternal } from "../../../entities/files/repository";
import { useI18n } from "../../../shared/i18n";
import type { UsageBalance, UsagePrefilledBalance } from "../../../shared/platform/types";
import { formatBalanceAmount, formatMoney, parsePriceInput } from "./usageCostFormat";
import type { UsageTranslate } from "./usageLabels";

type UsageBalancesProps = {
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

function balanceText(t: UsageTranslate, balance: UsageBalance): string {
  if (balance.status === "unsupported") return t("chat.usage.balance.unsupported");
  if (balance.status === "failed") return t("chat.usage.balance.failed");
  if (balance.unlimited && balance.remaining == null) return t("chat.usage.balance.unlimited");
  if (balance.remaining == null) return t("chat.usage.balance.unsupported");
  const value = formatBalanceAmount(balance);
  return balance.unit === "characters"
    ? t("chat.usage.balance.characters", { value })
    : t("chat.usage.balance.remaining", { value });
}

/** Balances the providers report, plus the ones the user typed in for those that report none. */
export function UsageBalances(props: UsageBalancesProps) {
  const { balances, billingUrls, currencies, prefilled, providers, currency, loading, saving, onSavePrefilled } = props;
  const { t } = useI18n();
  const [provider, setProvider] = useState("");
  const [amount, setAmount] = useState("");
  const [chosenUnit, setUnit] = useState("");
  const [copiedLink, setCopiedLink] = useState("");
  const prefilledProviders = new Set(prefilled.map((item) => item.provider));
  const reported = (balances ?? []).filter((item) => !prefilledProviders.has(item.provider));
  // A provider whose balance the API reports needs no estimate; everything else is filled in by hand.
  const queryable = new Set(
    (balances ?? []).filter((item) => item.status === "ok" && item.remaining != null).map((item) => item.provider),
  );
  const manual = [
    ...new Set([...prefilledProviders, ...(balances ?? []).map((item) => item.provider), ...providers]),
  ].filter((name) => !queryable.has(name));
  const target = manual.includes(provider) ? provider : (manual[0] ?? "");
  const unit = chosenUnit || prefilled.find((item) => item.provider === target)?.currency || currency;
  const selectProvider = (next: string) => {
    setProvider(next);
    setUnit("");
    setAmount("");
  };

  const billingLink = (provider: string) =>
    billingUrls[provider] ? (
      <button
        className="usage-cost__billing-link"
        onClick={() => {
          setCopiedLink("");
          openExternal(billingUrls[provider]).catch(() => setCopiedLink(billingUrls[provider]));
        }}
        title={billingUrls[provider]}
        type="button"
      >
        <span className="usage-cost__billing-text">{t("chat.usage.balance.open")}</span>
        <ExternalLink aria-hidden />
      </button>
    ) : null;

  const providerName = (provider: string, relay = false) => (
    <span className="usage-cost__balance-name">
      {provider}
      {relay ? <em className="usage-cost__tag">{t("chat.usage.relay")}</em> : null}
    </span>
  );

  const reportedRow = (balance: UsageBalance) => (
    <li className="usage-cost__balance-row" data-status={balance.status} key={`${balance.kind}:${balance.provider}`}>
      {providerName(balance.provider, balance.relay)}
      {queryable.has(balance.provider) || balance.status === "failed" ? (
        <span className="usage-cost__balance-value">{balanceText(t, balance)}</span>
      ) : (
        <button
          className="usage-cost__balance-value usage-cost__balance-pick"
          data-active={target === balance.provider ? "true" : "false"}
          onClick={() => selectProvider(balance.provider)}
          type="button"
        >
          <PenLine aria-hidden />
          {t("chat.usage.balance.unsupported")}
        </button>
      )}
      <span className="usage-cost__balance-actions">{billingLink(balance.provider)}</span>
    </li>
  );

  const estimateRow = (item: UsagePrefilledBalance) => {
    const unpriced = item.totalUnpricedRequests ?? item.unpricedRequests;
    const left = item.amount > 0 ? Math.min(1, Math.max(0, item.remaining / item.amount)) : 0;
    const amounts = [
      [t("chat.usage.prefill.entered"), item.amount],
      [t("chat.usage.prefill.delta"), item.spent],
      [t("chat.usage.prefill.cumulative"), item.totalSpent ?? item.spent],
    ] as const;
    return (
      <li className="usage-cost__balance-row usage-cost__estimate" data-status="estimate" key={item.provider}>
        {providerName(item.provider)}
        <span className="usage-cost__balance-value">
          <small>{t("chat.usage.prefill.left")}</small>
          <b>{formatMoney(item.remaining, item.currency)}</b>
        </span>
        <span className="usage-cost__balance-actions">{billingLink(item.provider)}</span>
        <span aria-hidden="true" className="usage-cost__meter">
          <i style={{ width: `${left * 100}%` }} />
        </span>
        <div className="usage-cost__estimate-foot">
          <dl className="usage-cost__amounts">
            {amounts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{formatMoney(value, item.currency)}</dd>
              </div>
            ))}
          </dl>
          <button
            className="usage-cost__clear"
            disabled={saving}
            onClick={() => void onSavePrefilled(item.provider, null, item.currency)}
            type="button"
          >
            <Trash2 aria-hidden />
            {t("chat.usage.prefill.remove")}
          </button>
        </div>
        {unpriced > 0 ? (
          <p className="usage-cost__hint">{t("chat.usage.prefill.inexact", { count: unpriced })}</p>
        ) : null}
      </li>
    );
  };

  const submit = () => {
    const value = parsePriceInput(amount);
    if (!target || value === undefined) return;
    void onSavePrefilled(target, value, unit).then((saved) => {
      if (saved) setAmount("");
    });
  };

  const known = reported.filter((item) => queryable.has(item.provider));
  const unknown = reported.filter((item) => !queryable.has(item.provider));
  const nothing = !loading && balances !== null && reported.length + prefilled.length === 0;
  // With no provider at all there is nothing to show or fill in.
  if (nothing && manual.length === 0) return null;

  return (
    <section className="usage-cost__section">
      <h4 className="usage-cost__heading">
        <Wallet aria-hidden />
        {t("chat.usage.balances.title")}
      </h4>
      {loading ? <p className="usage-cost__hint">{t("chat.usage.balances.loading")}</p> : null}
      {nothing ? <p className="usage-cost__hint">{t("chat.usage.balances.none")}</p> : null}
      {reported.length + prefilled.length ? (
        <ul className="usage-cost__balance-list">
          {known.map(reportedRow)}
          {prefilled.map(estimateRow)}
          {unknown.map(reportedRow)}
        </ul>
      ) : null}
      {copiedLink ? (
        <p className="usage-cost__hint" role="status">
          {t("chat.usage.balance.linkCopied")} {copiedLink}
        </p>
      ) : null}
      {manual.length ? (
        <div className="usage-cost__form usage-cost__form--balance">
          <label className="usage-cost__field">
            <span>{t("chat.usage.prefill.provider")}</span>
            <span className="usage-cost__picker">
              <select
                className="usage-cost__picker-select"
                onChange={(event) => selectProvider(event.target.value)}
                value={target}
              >
                {manual.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="usage-cost__picker-arrow" />
            </span>
          </label>
          <label className="usage-cost__field">
            <span>{t("chat.usage.prefill.amount")}</span>
            <input
              inputMode="decimal"
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0"
              type="text"
              value={amount}
            />
          </label>
          <label className="usage-cost__field">
            <span>{t("chat.usage.price.currency")}</span>
            <span className="usage-cost__picker">
              <select
                className="usage-cost__picker-select"
                onChange={(event) => setUnit(event.target.value)}
                value={unit}
              >
                {currencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="usage-cost__picker-arrow" />
            </span>
          </label>
          <button
            className="usage-cost__button usage-cost__button--primary"
            disabled={saving || !target || parsePriceInput(amount) === undefined}
            onClick={submit}
            type="button"
          >
            {t("chat.usage.prefill.title")}
          </button>
          {billingLink(target)}
          <p className="usage-cost__hint">{t("chat.usage.prefill.hint")}</p>
        </div>
      ) : null}
    </section>
  );
}
