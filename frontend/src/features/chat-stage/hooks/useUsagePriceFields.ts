import { useState } from "react";

import { type MessageKey, useI18n } from "../../../shared/i18n";
import type { UsageKind, UsageRow, UsageUserPrice } from "../../../shared/platform/types";
import { parsePriceInput } from "../components/usageCostFormat";

export const USAGE_PRICE_CURRENCIES = ["USD", "CNY"];

type PriceKey = "input" | "cached_input" | "output" | "per_10k_characters" | "per_image";

const TOKEN_FIELDS: Array<[PriceKey, MessageKey]> = [
  ["input", "chat.usage.price.input"],
  ["cached_input", "chat.usage.price.cachedInput"],
  ["output", "chat.usage.price.output"],
];
const FIELDS: Record<UsageKind, Array<[PriceKey, MessageKey]>> = {
  llm: TOKEN_FIELDS,
  t2i: [["per_image", "chat.usage.price.perImage"]],
  tts: [["per_10k_characters", "chat.usage.price.perChars"]],
  vision: TOKEN_FIELDS,
};

/** The figures that make up the user's own price of one model, as the text being typed. */
export function useUsagePriceFields(row: UsageRow, price?: UsageUserPrice) {
  const { t } = useI18n();
  const [currency, setCurrency] = useState((price?.currency || "USD").toUpperCase());
  const [values, setValues] = useState<Partial<Record<PriceKey, string>>>(() =>
    Object.fromEntries(FIELDS[row.kind].map(([key]) => [key, price?.[key] === undefined ? "" : String(price[key])])),
  );

  return {
    currency,
    fields: FIELDS[row.kind].map(([key, label]) => ({
      key,
      label: t(label),
      onChange: (value: string) => setValues((current) => ({ ...current, [key]: value })),
      value: values[key] ?? "",
    })),
    /** The price as typed; `null` when every field is empty, which means the public price table. */
    price: (): UsageUserPrice | null => {
      const typed = FIELDS[row.kind].map(([key]) => [key, parsePriceInput(values[key] ?? "")] as const);
      return typed.some(([, value]) => value !== undefined) ? { ...Object.fromEntries(typed), currency } : null;
    },
    setCurrency,
  };
}
