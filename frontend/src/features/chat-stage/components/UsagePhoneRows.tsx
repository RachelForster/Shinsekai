import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type { UsageRow } from "../../../shared/platform/types";
import { USAGE_PRICE_CURRENCIES, useUsagePriceFields } from "../hooks/useUsagePriceFields";
import { UsagePhoneList } from "./UsagePhoneList";
import { currencyOptions, UsagePhonePicker } from "./UsagePhonePicker";
import type { UsagePriceFormProps } from "./UsagePriceForm";
import type { UsageRowsProps } from "./UsageRowsTable";
import {
  convertAmount,
  formatMoney,
  formatTokenCount,
  groupUsageRows,
  sumInCurrency,
  usagePriceKey,
  usageRowKey,
} from "./usageCostFormat";
import { usageCostNote, usageFeatureLabel, type UsageTranslate } from "./usageLabels";

function usedAmounts(t: UsageTranslate, row: UsageRow): string[] {
  if (row.kind === "tts") return [`${formatTokenCount(row.characters)} ${t("chat.usage.col.characters")}`];
  if (row.kind === "t2i") return [`${formatTokenCount(row.images)} ${t("chat.usage.col.images")}`];
  return [
    `${t("chat.usage.col.input")} ${formatTokenCount(row.inputTokens)}`,
    `${t("chat.usage.col.cached")} ${formatTokenCount(row.cachedInputTokens)}`,
    `${t("chat.usage.col.output")} ${formatTokenCount(row.outputTokens)}`,
  ];
}

/** Every API that was called, one card per category; tapping an API opens its price. */
export function UsagePhoneRows({ currency, onSavePrice, saving, summary }: UsageRowsProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState("");
  const [failed, setFailed] = useState("");
  const rates = summary.exchangeRates.rates;

  const apiRow = (row: UsageRow) => {
    const key = usageRowKey(row);
    const open = editing === key;
    const cost = row.cost == null ? null : convertAmount(row.cost, row.currency, currency, rates);
    return (
      <li className="usage-phone__api" key={key}>
        <button
          aria-expanded={open}
          className="usage-phone__api-summary"
          onClick={() => setEditing(open ? "" : key)}
          type="button"
        >
          <span className="usage-phone__name">{row.model || row.provider}</span>
          <strong className="usage-phone__money" data-unpriced={cost == null ? "true" : undefined}>
            {cost == null ? t("chat.usage.unpriced") : formatMoney(cost, currency)}
          </strong>
          <span className="usage-phone__muted">
            {row.provider} · {usageFeatureLabel(t, row.feature)} · {t("chat.usage.requests", { count: row.requests })}
            {row.tier ? <em className="usage-phone__tag">{row.tier}</em> : null}
            {row.relay ? <em className="usage-phone__tag">{t("chat.usage.relay")}</em> : null}
          </span>
          <span className="usage-phone__muted usage-phone__estimated">
            {cost != null && row.estimated ? t("chat.usage.estimated") : null}
          </span>
          <span className="usage-phone__muted usage-phone__used">
            {usedAmounts(t, row).map((amount) => (
              <span key={amount}>{amount}</span>
            ))}
          </span>
          <ChevronDown aria-hidden className="usage-phone__chevron" />
        </button>
        {open ? (
          <div className="usage-phone__drawer">
            <p className="usage-phone__hint">
              {usageCostNote(t, row, currency)}
              {row.relay ? <span>{t("chat.usage.relayHint")}</span> : null}
            </p>
            <PriceForm
              busy={saving}
              onSave={(price) => {
                setFailed("");
                void onSavePrice(row, price).then((saved) => (saved ? setEditing("") : setFailed(key)));
              }}
              price={summary.userPrices[usagePriceKey(row)]}
              row={row}
            />
            {failed === key ? (
              <p className="usage-phone__error" role="alert">
                {t("chat.usage.price.saveFailed")}
              </p>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section className="usage-phone__section">
      <h3 className="usage-phone__title">{t("chat.usage.rows.title")}</h3>
      {groupUsageRows(summary.rows).map((group) => {
        const subtotal = sumInCurrency(group.totals, currency, rates);
        return (
          <div className="usage-phone__card" key={group.kind}>
            <h4 className="usage-phone__group">
              <span>{t(`chat.usage.kind.${group.kind}`)}</span>
              <span>{subtotal == null ? "—" : formatMoney(subtotal, currency)}</span>
            </h4>
            <UsagePhoneList items={group.rows}>{apiRow}</UsagePhoneList>
          </div>
        );
      })}
    </section>
  );
}

function PriceForm({ busy, onSave, price, row }: UsagePriceFormProps) {
  const { t } = useI18n();
  const form = useUsagePriceFields(row, price);
  return (
    <div className="usage-phone__form">
      {form.fields.map((field) => (
        <label className="usage-phone__field" key={field.key}>
          <span>{field.label}</span>
          <input
            inputMode="decimal"
            onChange={(event) => field.onChange(event.target.value)}
            placeholder="—"
            type="text"
            value={field.value}
          />
        </label>
      ))}
      <div className="usage-phone__field">
        <span aria-hidden>{t("chat.usage.price.currency")}</span>
        <UsagePhonePicker
          label={t("chat.usage.price.currency")}
          onChange={form.setCurrency}
          options={currencyOptions(USAGE_PRICE_CURRENCIES)}
          value={form.currency}
        />
      </div>
      <p className="usage-phone__hint">{t("chat.usage.price.hint")}</p>
      <div className="usage-phone__actions">
        <button
          className="usage-phone__button usage-phone__button--primary"
          disabled={busy}
          onClick={() => onSave(form.price())}
          type="button"
        >
          {t("chat.usage.price.save")}
        </button>
        {price ? (
          <button className="usage-phone__button" disabled={busy} onClick={() => onSave(null)} type="button">
            {t("chat.usage.price.remove")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
