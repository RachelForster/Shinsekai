import { useI18n } from "../../../shared/i18n";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { SmartSpriteRecommendBanner } from "../SmartSpriteRecommendBanner";
import { resolveDialogFormatLabel, SystemPromptDialog } from "../SystemPromptDialog";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";
import { TemplateSummaryBar } from "./TemplateSummaryBar";

export function TemplateSystemPromptSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();

  return (
    <>
      <TemplateSummaryBar
        badges={
          <span className={`template-status-pill ${ctx.systemStatusPill.className}`}>{ctx.systemStatusPill.label}</span>
        }
        editAriaLabel={t("template.bar.editSystemPrompt")}
        onEdit={() => ctx.setSystemPromptDialogOpen(true)}
        sectionId="system-prompt"
        title={t("template.bar.systemPrompt")}
      >
        <div className="template-summary-chips">
          <span className="template-summary-pill">
            {t("template.bar.outputFormat", {
              format: resolveDialogFormatLabel(ctx.outputFormat, ctx.dialogFormats),
            })}
          </span>
          <span className="template-summary-pill">
            {t(ctx.mediaSelectionMode === "semantic" ? "template.semanticMedia.label" : "template.bar.mediaIndexed")}
          </span>
          <span className="template-summary-pill">
            {t("template.bar.rulesEnabledCount", { count: ctx.enabledRulesCount })}
          </span>
        </div>
      </TemplateSummaryBar>

      <SmartSpriteRecommendBanner
        characters={ctx.highSpriteCharacters}
        onEnable={ctx.enableSmartSpriteFromBanner}
        pending={ctx.smartSpritePending}
        visible={ctx.showSmartSpriteBanner}
      />

      <SystemPromptDialog
        canAutoSync={
          ctx.selectedCharacters.length > 0 && (ctx.selectedCharacters.length <= 4 || Boolean(ctx.characterPromptMode))
        }
        dialogFormats={ctx.dialogFormats}
        generating={ctx.generatePending}
        onClose={() => ctx.setSystemPromptDialogOpen(false)}
        onConfirm={ctx.handleConfirmSystemPrompt}
        onRegenerate={ctx.handleRegenerateFromDialog}
        open={ctx.systemPromptDialogOpen}
        rules={{
          maxDialogItems: ctx.maxDialogItems,
          maxSpeechChars: ctx.maxSpeechChars,
          mediaSelectionMode: ctx.mediaSelectionMode,
          outputFormat: ctx.outputFormat,
          useChoice: ctx.useChoice,
          useCot: ctx.useCot,
          useEffectPrompt: ctx.useEffectPrompt,
          useNarration: ctx.useNarration,
          useStat: ctx.useStat,
          useTranslation: ctx.useTranslation,
        }}
        systemConfigStale={ctx.systemConfigStale}
        systemManuallyEdited={ctx.systemManuallyEdited}
        systemText={ctx.draft.system ?? ""}
      />
    </>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateSystemPromptSection,
  id: "system-prompt",
  order: 30,
  slot: "main",
});
