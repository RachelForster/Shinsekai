import { useI18n } from "../../../shared/i18n";
import type { UsageRow, UsageUserPrice } from "../../../shared/platform/types";
import { USAGE_PRICE_CURRENCIES, useUsagePriceFields } from "../hooks/useUsagePriceFields";

export type UsagePriceFormProps = {
  row: UsageRow;
  price?: UsageUserPrice;
  busy: boolean;
  onSave: (price: UsageUserPrice | null) => void;
};

/** Inline editor for the user's own price of one model. */
export function UsagePriceForm({ row, price, busy, onSave }: UsagePriceFormProps) {
  const { t } = useI18n();
  const form = useUsagePriceFields(row, price);

  return (
    <div className="usage-cost__form">
      {form.fields.map((field) => (
        <label className="usage-cost__field" key={field.key}>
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
      <label className="usage-cost__field">
        <span>{t("chat.usage.price.currency")}</span>
        <select onChange={(event) => form.setCurrency(event.target.value)} value={form.currency}>
          {USAGE_PRICE_CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      <button className="usage-cost__button" disabled={busy} onClick={() => onSave(form.price())} type="button">
        {t("chat.usage.price.save")}
      </button>
      {price ? (
        <button className="usage-cost__button" disabled={busy} onClick={() => onSave(null)} type="button">
          {t("chat.usage.price.remove")}
        </button>
      ) : null}
      <p className="usage-cost__hint">{t("chat.usage.price.hint")}</p>
    </div>
  );
}
