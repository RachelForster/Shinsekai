import type { useI18n } from "../../../shared/i18n";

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
