import { useMemo } from "react";

import { useI18n } from "../../shared/i18n";
import { usePluginPageSectionDescriptors } from "../../shared/plugin/PluginPageSections";
import { PageSectionHost, resolveVisibleSections } from "../../shared/ui";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { MobileAccessDialog } from "../mobile-access/MobileAccessDialog";
import { PrimaryCharacterDialog } from "./PrimaryCharacterDialog";
import { SmartSpriteRecommendDialog } from "./SmartSpriteRecommendDialog";
import { TemplatePageFooter } from "./TemplatePageFooter";
import { TemplatePageHeader } from "./TemplatePageHeader";
import { useTemplateEditorController, type TemplateEditorPageProps } from "./controllers/useTemplateEditorController";
import type { TemplateEditorContext, TemplateSectionSlot } from "./templateContext";
import { TEMPLATE_EDITOR_SECTION_MAP } from "./templateSections";
import "./TemplateEditorPage.css";
import "./TemplateSetupLayout.css";

export function TemplateEditorPage(props: TemplateEditorPageProps) {
  const { t } = useI18n();
  const ctx = useTemplateEditorController(props);
  const entityId = ctx.templateSelectValue || ctx.draft.id || undefined;
  const sectionExtra = useMemo(() => (ctx.behaviorId ? { behaviorId: ctx.behaviorId } : undefined), [ctx.behaviorId]);
  const pluginSections = usePluginPageSectionDescriptors<TemplateEditorContext, TemplateSectionSlot>(
    { entityId, entityType: "template", extra: sectionExtra, page: "template" },
    {
      context: { entityId, entityType: "template", extra: sectionExtra, page: "template" },
      defaultSlot: "main",
      orderBase: 0,
      preserveDeclaredSlot: true,
    },
  );
  const builtinSections = useMemo(
    () =>
      ctx.setup.blocks.flatMap((block) => {
        const descriptor = TEMPLATE_EDITOR_SECTION_MAP.get(block.blockId);
        if (!descriptor) {
          return [];
        }
        return [{ ...descriptor, order: block.order, slot: block.slot }];
      }),
    [ctx.setup.blocks],
  );
  const filteredPluginSections = useMemo(
    () =>
      ctx.setup.showSidebarSetting
        ? pluginSections
        : pluginSections.filter((section) => (section.slot ?? "main") !== "sidebar"),
    [ctx.setup.showSidebarSetting, pluginSections],
  );
  const allSections = useMemo(
    () => [...builtinSections, ...filteredPluginSections],
    [builtinSections, filteredPluginSections],
  );
  const sidebarVisible = ctx.setup.showSidebarSetting && resolveVisibleSections(allSections, ctx, "sidebar").length > 0;

  return (
    // Nothing can be chosen until the last options are back: they would replace it, or pass for its system prompt.
    <div className="page template-page" {...(ctx.optionsRestored ? undefined : { inert: "" })}>
      {ctx.setup.showTemplateHeader ? <TemplatePageHeader ctx={ctx} /> : null}

      <div className={`template-workbench${sidebarVisible ? "" : " template-workbench--single"}`}>
        <section className="template-workbench__main">
          <PageSectionHost ctx={ctx} sections={allSections} slot="main" />
        </section>

        {sidebarVisible ? (
          <aside className="template-options-panel">
            <div className="template-options-panel__header">
              <h2 className="template-options-panel__title">{t("template.section.stageRuntime")}</h2>
            </div>
            <PageSectionHost ctx={ctx} sections={allSections} slot="sidebar" />
          </aside>
        ) : null}
      </div>

      {ctx.setup.showLaunchFooter ? <TemplatePageFooter ctx={ctx} /> : null}

      <PrimaryCharacterDialog
        characters={ctx.selectedCharacterRecords.filter((character) => character.name !== ctx.effectivePlayerCharacter)}
        initialPrimaryCharacters={ctx.primaryCharacters}
        onConfirm={(names) => void ctx.confirmPrimaryCharacters(names)}
        onUseAll={ctx.useAllCharactersAsPrimary}
        open={ctx.primaryCharacterDialogOpen}
        pending={ctx.ensureBriefsPending}
      />
      <SmartSpriteRecommendDialog
        characters={ctx.smartSpriteDialogCharacters}
        onContinueIndexed={ctx.continueWithoutSmartSprite}
        onDismiss={ctx.dismissSmartSpriteDialog}
        onEnableAndStart={() => void ctx.enableSmartSpriteAndLaunch()}
        open={ctx.smartSpriteDialogOpen}
        pending={ctx.smartSpritePending}
        systemManuallyEdited={ctx.smartSpriteDialogManualSystem}
      />
      <ChatInitializationDialog
        error={ctx.initializationError}
        onClose={ctx.closeInitialization}
        open={!ctx.initializationServiceProvided && ctx.initializationOpen}
        pending={ctx.initializationPending}
        task={ctx.initializationTask}
      />
      <MobileAccessDialog
        info={ctx.mobileAccessInfo}
        onClose={ctx.closeMobileAccess}
        onOpenLocalChat={ctx.openLocalChatFromMobile}
      />
    </div>
  );
}
