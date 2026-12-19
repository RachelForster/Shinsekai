import type { CSSProperties } from "react";

import { useI18n } from "../../../shared/i18n";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { UserPromptPresetsDialog } from "../UserPromptPresetsDialog";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";
import { TemplateSummaryBar } from "./TemplateSummaryBar";

export function TemplatePresetPromptsSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();

  return (
    <>
      <TemplateSummaryBar
        badges={
          ctx.resolvedSelectedPresets.length > 0 ? (
            <span className="template-summary-pill">
              {t("template.bar.presetsSelectedCount", { count: ctx.resolvedSelectedPresets.length })}
            </span>
          ) : null
        }
        editAriaLabel={t("template.bar.editPresetPrompts")}
        onEdit={() => ctx.setUserPromptDialogOpen(true)}
        sectionId="preset-prompts"
        title={t("template.bar.presetPrompts")}
      >
        {ctx.resolvedSelectedPresets.length === 0 ? (
          <span className="template-summary-bar__empty">{t("template.bar.noPresets")}</span>
        ) : (
          <div className="template-summary-chips" role="list">
            {ctx.visiblePresetChips.map((preset) => (
              <span
                className={`template-summary-chip${preset.isDeleted ? " is-unavailable" : ""}`}
                key={preset.id}
                role="listitem"
                style={
                  {
                    "--template-character-color": preset.color || "#5b8def",
                  } as CSSProperties
                }
              >
                <span aria-hidden className="template-character-card__dot" />
                <span className="template-summary-chip__name">{preset.name}</span>
                {preset.isDeleted ? (
                  <span className="template-summary-chip__badge">{t("template.presets.deletedBadge")}</span>
                ) : null}
              </span>
            ))}
            {ctx.hiddenPresetCount > 0 ? (
              <span className="template-summary-pill">
                {t("template.bar.moreItems", { count: ctx.hiddenPresetCount })}
              </span>
            ) : null}
          </div>
        )}
      </TemplateSummaryBar>

      <UserPromptPresetsDialog
        appliedPresets={ctx.appliedPresetsSnapshot}
        baseScenario={ctx.baseScenario}
        library={ctx.presetsLibrary}
        libraryError={ctx.presetsLibraryError ? t("template.presets.loadFailed") : ""}
        libraryLoading={ctx.presetsLibraryPending}
        libraryReady={ctx.presetsLibraryReady}
        onClose={() => ctx.setUserPromptDialogOpen(false)}
        onConfirm={ctx.handleConfirmUserPrompt}
        onRetryLibrary={ctx.retryPresetsLibrary}
        onSaveLibrary={ctx.saveLibraryPresets}
        open={ctx.userPromptDialogOpen}
        savingLibrary={ctx.savePresetsPending}
        selectedPresetIds={ctx.draft.selectedPresetIds ?? []}
      />
    </>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplatePresetPromptsSection,
  id: "preset-prompts",
  order: 20,
  slot: "main",
});
