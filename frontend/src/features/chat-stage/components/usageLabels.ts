import type { useI18n } from "../../../shared/i18n";
import type { UsageRow } from "../../../shared/platform/types";
import { formatMoney } from "./usageCostFormat";

export type UsageTranslate = ReturnType<typeof useI18n>["t"];
type UsageMessageKey = Parameters<UsageTranslate>[0];

const FEATURES = new Set([
  "chat",
  "compact",
  "memory",
  "proactive",
  "perception",
  "stage_cues",
  "speech",
  "vision",
  "image",
  "story",
  "character",
  "voice",
  "theme",
  "translate",
  "novel",
  "reminder",
  "behavior",
  "plugin",
  "other",
]);

/** Display name of a usage feature; an unknown one (from a plugin) is shown as is. */
export function usageFeatureLabel(t: UsageTranslate, feature: string): string {
  return FEATURES.has(feature) ? t(`chat.usage.feature.${feature}` as UsageMessageKey) : feature;
}

export function usageSourceLabel(t: UsageTranslate, source: string | undefined): string {
  return source ? t(`chat.usage.source.${source}` as UsageMessageKey) : t("chat.usage.unpriced");
}

/** Where a row's cost comes from, and what was billed when it is shown in another currency. */
export function usageCostNote(t: UsageTranslate, row: UsageRow, currency: string): string {
  const source = usageSourceLabel(
    t,
    row.sources.find((item) => item !== "none"),
  );
  return row.cost != null && row.currency !== currency
    ? `${source} · ${t("chat.usage.converted", { original: formatMoney(row.cost, row.currency) })}`
    : source;
}
