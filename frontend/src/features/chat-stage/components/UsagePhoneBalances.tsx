import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type { UsagePrefilledBalance } from "../../../shared/platform/types";
import { useBillingPage } from "../hooks/useBillingPage";
import { balanceText, groupBalances, type UsageBalancesProps } from "./usageBalanceGroups";
import { formatMoney, parsePriceInput } from "./usageCostFormat";
import { currencyOptions, UsagePhonePicker } from "./UsagePhonePicker";

/** What is left at each provider, one card each. A balance no provider reports is typed in on its own card. */
export function UsagePhoneBalances(props: UsageBalancesProps) {
  const { balances, billingUrls, currencies, currency, loading, onSavePrefilled, prefilled, saving } = props;
  const { t } = useI18n();
  const [editing, setEditing] = useState("");
  const [failed, setFailed] = useState("");
  const { copiedLink, openBillingPage } = useBillingPage();
  const waiting = loading || balances === null;
  const { known, manual, unknown } = groupBalances(props);
  // Until the providers have answered, whether a balance has to be typed in is not known yet.
  const typedIn = waiting ? prefilled.map((item) => item.provider) : manual;
  if (!waiting && known.length + typedIn.length === 0) return null;

  const save = (provider: string, amount: number | null, unit: string) => {
    setFailed("");
    void onSavePrefilled(provider, amount, unit).then((saved) => (saved ? setEditing("") : setFailed(provider)));
  };

  const billingLink = (provider: string) =>
    billingUrls[provider] ? (
      <button
        aria-label={t("chat.usage.balance.open")}
        className="usage-phone__link"
        onClick={() => openBillingPage(billingUrls[provider])}
        type="button"
      >
        <ExternalLink aria-hidden />
      </button>
    ) : null;

  const providerName = (provider: string, relay = false) => (
    <span className="usage-phone__name">
      {provider}
      {relay ? <em className="usage-phone__tag">{t("chat.usage.relay")}</em> : null}
    </span>
  );

  const typedInCard = (provider: string) => {
    const estimate = prefilled.find((item) => item.provider === provider);
    const answer = unknown.find((item) => item.provider === provider);
    const open = editing === provider;
    const toggle = (
      <button
        aria-expanded={open}
        className={estimate ? "usage-phone__button" : "usage-phone__fill"}
        onClick={() => setEditing(open ? "" : provider)}
        type="button"
      >
        {t("chat.usage.prefill.title")}
      </button>
    );
    return (
      <li className="usage-phone__card usage-phone__provider" key={provider}>
        <div className="usage-phone__provider-bar">
          {providerName(provider, answer?.relay)}
          {estimate ? null : toggle}
          {billingLink(provider)}
        </div>
        {answer?.status === "failed" ? <p className="usage-phone__hint">{balanceText(t, answer)}</p> : null}
        {estimate ? (
          <>
            <Estimate item={estimate} />
            <div className="usage-phone__actions">
              {toggle}
              <button
                className="usage-phone__button"
                disabled={saving}
                onClick={() => save(provider, null, estimate.currency)}
                type="button"
              >
                {t("chat.usage.prefill.remove")}
              </button>
            </div>
          </>
        ) : null}
        {open ? (
          <BalanceForm
            currencies={currencies}
            currency={estimate?.currency || currency}
            onSave={(amount, unit) => save(provider, amount, unit)}
            saving={saving}
          />
        ) : null}
        {failed === provider ? (
          <p className="usage-phone__error" role="alert">
            {t("chat.usage.balance.saveFailed")}
          </p>
        ) : null}
      </li>
    );
  };

  return (
    <section className="usage-phone__section">
      <h3 className="usage-phone__title">{t("chat.usage.balances.title")}</h3>
      <ul className="usage-phone__list usage-phone__providers">
        {known.map((balance) => (
          <li className="usage-phone__card usage-phone__provider" key={`${balance.kind}:${balance.provider}`}>
            <div className="usage-phone__provider-bar">
              {providerName(balance.provider, balance.relay)}
              <strong className="usage-phone__money">{balanceText(t, balance)}</strong>
              {billingLink(balance.provider)}
            </div>
          </li>
        ))}
        {typedIn.map(typedInCard)}
      </ul>
      {waiting ? (
        <p className="usage-phone__card usage-phone__status" role="status">
          {t("chat.usage.balances.loading")}
        </p>
      ) : null}
      {copiedLink ? (
        <p className="usage-phone__hint" role="status">
          {t("chat.usage.balance.linkCopied")} {copiedLink}
        </p>
      ) : null}
    </section>
  );
}

function Estimate({ item }: { item: UsagePrefilledBalance }) {
  const { t } = useI18n();
  const left = item.amount > 0 ? Math.min(1, Math.max(0, item.remaining / item.amount)) : 0;
  const unpriced = item.totalUnpricedRequests ?? item.unpricedRequests;
  const amounts = [
    [t("chat.usage.prefill.entered"), item.amount],
    [t("chat.usage.prefill.delta"), item.spent],
    [t("chat.usage.prefill.cumulative"), item.totalSpent ?? item.spent],
  ] as const;
  return (
    <>
      <dl className="usage-phone__figures usage-phone__estimate">
        <div className="usage-phone__sum">
          <dt>{t("chat.usage.prefill.left")}</dt>
          <dd>{formatMoney(item.remaining, item.currency)}</dd>
          <dd aria-hidden="true" className="usage-phone__meter">
            <i style={{ width: `${left * 100}%` }} />
          </dd>
        </div>
        {amounts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{formatMoney(value, item.currency)}</dd>
          </div>
        ))}
      </dl>
      {unpriced > 0 ? (
        <p className="usage-phone__hint">{t("chat.usage.prefill.inexact", { count: unpriced })}</p>
      ) : null}
    </>
  );
}

type BalanceFormProps = {
  currencies: string[];
  currency: string;
  onSave: (amount: number, currency: string) => void;
  saving: boolean;
};

function BalanceForm({ currencies, currency, onSave, saving }: BalanceFormProps) {
  const { t } = useI18n();
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState(currency);
  const value = parsePriceInput(amount);
  return (
    <div className="usage-phone__form">
      <label className="usage-phone__field">
        <span>{t("chat.usage.prefill.amount")}</span>
        <input
          inputMode="decimal"
          onChange={(event) => setAmount(event.target.value)}
          placeholder="0"
          type="text"
          value={amount}
        />
      </label>
      <div className="usage-phone__field">
        <span aria-hidden>{t("chat.usage.price.currency")}</span>
        <UsagePhonePicker
          label={t("chat.usage.price.currency")}
          onChange={setUnit}
          options={currencyOptions(currencies)}
          value={unit}
        />
      </div>
      <p className="usage-phone__hint">{t("chat.usage.prefill.hint")}</p>
      <div className="usage-phone__actions">
        <button
          className="usage-phone__button usage-phone__button--primary"
          disabled={saving || value === undefined}
          onClick={() => value !== undefined && onSave(value, unit)}
          type="button"
        >
          {t("chat.usage.price.save")}
        </button>
      </div>
    </div>
  );
}
