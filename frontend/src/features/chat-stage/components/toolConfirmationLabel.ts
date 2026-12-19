import type { useI18n } from "../../../shared/i18n";

/** The confirm button's text. Handing a job to the assistant gets plain words; other tools show their name. */
export function toolConfirmationLabel(toolName: string, t: ReturnType<typeof useI18n>["t"]): string {
  return toolName === "request_agent"
    ? t("chat.toolConfirmation.confirmHandOff")
    : t("chat.toolConfirmation.confirm", { tool: toolName });
}
