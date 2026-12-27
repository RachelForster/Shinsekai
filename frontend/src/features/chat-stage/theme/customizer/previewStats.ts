import type { TranslateFn } from "../../../../shared/i18n";
import type { ChatStat } from "../../../../shared/platform/types";

/** The stats a full scene shows: beside the stage on a desktop, on the top bar's button on a phone. */
export function previewStats(t: TranslateFn): ChatStat[] {
  return [
    { icon: "heart", label: t("chat.theme.customizer.previewName"), max: 100, value: 82 },
    { icon: "sparkles", label: t("chat.theme.customizer.previewStatBond"), max: 10, value: 7 },
  ];
}
