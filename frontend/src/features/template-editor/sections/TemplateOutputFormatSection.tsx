import { useMemo } from "react";

import { useI18n } from "../../../shared/i18n";
import { definePageSection, Select, type PageSectionProps } from "../../../shared/ui";
import { SemanticMediaSwitch } from "../SemanticMediaSwitch";
import { resolveDialogFormatLabel } from "../SystemPromptDialog";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";
import { DEFAULT_NEW_OUTPUT_FORMAT, FALLBACK_DIALOG_FORMATS } from "../templateFlow";

export function TemplateOutputFormatSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();
  const formatOptions = useMemo(
    () => (ctx.dialogFormats?.length ? ctx.dialogFormats : FALLBACK_DIALOG_FORMATS),
    [ctx.dialogFormats],
  );
  const override = ctx.setup.blockOverridesById.get("output-format");
  const title = override?.title || t("template.bar.outputFormatTitle");

  return (
    <section className="template-user-prompt-card template-output-format-card" data-section="output-format">
      <div className="template-summary-bar__header">
        <span className="template-panel__label">{title}</span>
      </div>
      <div className="template-output-format-card__body">
        <label className="template-side-field">
          <span className="template-side-field__label">{t("template.field.outputFormat")}</span>
          <Select
            aria-label={t("template.field.outputFormat")}
            onChange={(event) => {
              const nextFormat = event.target.value || formatOptions[0]?.id || DEFAULT_NEW_OUTPUT_FORMAT;
              ctx.setSessionDraftActive(true);
              ctx.setOutputFormat(nextFormat);
              ctx.updateDraft({ outputFormat: nextFormat });
            }}
            value={ctx.outputFormat}
          >
            {formatOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {resolveDialogFormatLabel(option.id, formatOptions)}
              </option>
            ))}
          </Select>
          <span className="ui-hint">{t("template.field.outputFormatHint")}</span>
        </label>
        <SemanticMediaSwitch
          checked={ctx.mediaSelectionMode === "semantic"}
          onChange={(enabled) => ctx.setMediaSelectionMode(enabled ? "semantic" : "indexed")}
          verifyOnMount={false}
        />
      </div>
    </section>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateOutputFormatSection,
  id: "output-format",
  order: 35,
  slot: "main",
});
