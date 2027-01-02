import type { useI18n } from "../i18n";

const SHOWN_NAMES = 5;

/** The first few names of a selection, and how many more there are. */
export function listBatchNames(names: readonly string[], t: ReturnType<typeof useI18n>["t"]): string {
  const shown = names.slice(0, SHOWN_NAMES).join(", ");
  return names.length > SHOWN_NAMES
    ? t("common.batchMoreNames", { count: names.length - SHOWN_NAMES, names: shown })
    : shown;
}
