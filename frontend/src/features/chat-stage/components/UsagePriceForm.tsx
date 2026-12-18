import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type { UsageRow, UsageUserPrice } from "../../../shared/platform/types";
import { parsePriceInput } from "./usageCostFormat";

const CURRENCIES = ["USD", "CNY"];

type UsagePriceFormProps = {
  row: UsageRow;
  price?: UsageUserPrice;
  busy: boolean;
  onSave: (price: UsageUserPrice | null) => void;
};

function initial(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

/** Inline editor for the user's own price of one model. */
export function UsagePriceForm({ row, price, busy, onSave }: UsagePriceFormProps) {
  const { t } = useI18n();
  const speech = row.kind === "tts";
  const image = row.kind === "t2i";
  const [input, setInput] = useState(initial(price?.input));
  const [cached, setCached] = useState(initial(price?.cached_input));
  const [output, setOutput] = useState(initial(price?.output));
  const [perChars, setPerChars] = useState(initial(price?.per_10k_characters));
  const [perImage, setPerImage] = useState(initial(price?.per_image));
  const [currency, setCurrency] = useState((price?.currency || "USD").toUpperCase());

  const submit = () => {
    const next: UsageUserPrice = image
      ? { per_image: parsePriceInput(perImage) }
      : speech
        ? { per_10k_characters: parsePriceInput(perChars) }
        : { input: parsePriceInput(input), cached_input: parsePriceInput(cached), output: parsePriceInput(output) };
    const filled = Object.values(next).some((value) => value !== undefined);
    onSave(filled ? { ...next, currency } : null);
  };

  const field = (label: string, value: string, onChange: (next: string) => void) => (
    <label className="usage-cost__field">
      <span>{label}</span>
      <input
        inputMode="decimal"
        onChange={(event) => onChange(event.target.value)}
        placeholder="—"
        type="text"
        value={value}
      />
    </label>
  );

  return (
    <div className="usage-cost__form">
      {image ? (
        field(t("chat.usage.price.perImage"), perImage, setPerImage)
      ) : speech ? (
        field(t("chat.usage.price.perChars"), perChars, setPerChars)
      ) : (
        <>
          {field(t("chat.usage.price.input"), input, setInput)}
          {field(t("chat.usage.price.cachedInput"), cached, setCached)}
          {field(t("chat.usage.price.output"), output, setOutput)}
        </>
      )}
      <label className="usage-cost__field">
        <span>{t("chat.usage.price.currency")}</span>
        <select onChange={(event) => setCurrency(event.target.value)} value={currency}>
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      <button className="usage-cost__button" disabled={busy} onClick={submit} type="button">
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
