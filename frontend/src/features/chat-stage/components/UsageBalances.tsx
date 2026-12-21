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
        {t("chat.usage.balance.open")} ↗
      </button>
    ) : null;

  const submit = () => {
    const value = parsePriceInput(amount);
    if (!target || value === undefined) return;
    void onSavePrefilled(target, value, unit).then((saved) => {
      if (saved) setAmount("");
    });
  };

  return (
    <section className="usage-cost__section">
      <h4 className="usage-cost__heading">{t("chat.usage.balances.title")}</h4>
      {loading ? <p className="usage-cost__hint">{t("chat.usage.balances.loading")}</p> : null}
      {!loading && balances && reported.length + prefilled.length === 0 ? (
        <p className="usage-cost__hint">{t("chat.usage.balances.none")}</p>
      ) : null}
      <div className="usage-cost__balances">
        {reported.map((balance) => (
          <span className="usage-cost__balance-item" key={`${balance.kind}:${balance.provider}`}>
            {queryable.has(balance.provider) || balance.status === "failed" ? (
              <span className="usage-cost__balance" data-status={balance.status}>
                {balance.provider}
                <b>{balanceText(t, balance)}</b>
              </span>
            ) : (
              <button
                className="usage-cost__balance usage-cost__balance--manual"
                data-active={target === balance.provider ? "true" : "false"}
                onClick={() => selectProvider(balance.provider)}
                type="button"
              >
                {balance.provider}
                <b>{t("chat.usage.balance.unsupported")}</b>
              </button>
            )}
            {billingLink(balance.provider)}
          </span>
        ))}
        {prefilled.map((item) => {
          const unpriced = item.totalUnpricedRequests ?? item.unpricedRequests;
          const amounts = [
            [t("chat.usage.prefill.left"), item.remaining],
            [t("chat.usage.prefill.entered"), item.amount],
            [t("chat.usage.prefill.delta"), item.spent],
            [t("chat.usage.prefill.cumulative"), item.totalSpent ?? item.spent],
          ] as const;
          return (
            <section className="usage-cost__estimate" key={item.provider}>
              <div className="usage-cost__estimate-head">
                <strong>{item.provider}</strong>
                {billingLink(item.provider)}
                <button
                  type="button"
                  disabled={saving}
                  className="usage-cost__clear"
                  onClick={() => void onSavePrefilled(item.provider, null, item.currency)}
                >
                  {t("chat.usage.prefill.remove")}
                </button>
              </div>
              <dl className="usage-cost__metrics">
                {amounts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{formatMoney(value, item.currency)}</dd>
                  </div>
                ))}
              </dl>
              {unpriced > 0 && (
                <p className="usage-cost__hint">{t("chat.usage.prefill.inexact", { count: unpriced })}</p>
              )}
            </section>
          );
        })}
      </div>
      {copiedLink ? (
        <p className="usage-cost__hint" role="status">
          {t("chat.usage.balance.linkCopied")} {copiedLink}
        </p>
      ) : null}
      {manual.length ? (
        <div className="usage-cost__form">
          <label className="usage-cost__field">
            <span>{t("chat.usage.prefill.provider")}</span>
            <select onChange={(event) => selectProvider(event.target.value)} value={target}>
              {manual.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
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
            <select onChange={(event) => setUnit(event.target.value)} value={unit}>
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <button
            className="usage-cost__button"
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
