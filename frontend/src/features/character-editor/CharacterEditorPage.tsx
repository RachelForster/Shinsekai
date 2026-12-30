import { useMemo, useState } from "react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../shared/i18n";
import { usePluginPageSectionDescriptors } from "../../shared/plugin/PluginPageSections";
import { AlertDialog, PageSectionHost, PageSectionNav, useVisibleSectionNavItems } from "../../shared/ui";
import { CharacterBatchManageDialog } from "./CharacterBatchManageDialog";
import { CharacterImportGuideBanner } from "./CharacterImportGuideBanner";
import { CharacterPageHeader } from "./CharacterPageHeader";
import { CharacterRenameTextDialog } from "./CharacterRenameTextDialog";
import type { CharacterPageContext, CharacterSectionSlot } from "./characterContext";
import { CHARACTER_EDITOR_SECTIONS } from "./characterSections";
import { SpriteGenerationPage } from "./SpriteGenerationPage";
import { useCharacterPageController } from "./controllers/useCharacterPageController";
import { CharacterMobileScreens } from "./mobile/CharacterMobileScreens";
import "./CharacterEditorPage.css";

export { mergeSprites } from "./characterContext";

export function CharacterEditorPage() {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const ctx = useCharacterPageController();
  const [batchManageOpen, setBatchManageOpen] = useState(false);
  const entityId = ctx.isCreating ? undefined : ctx.currentCharacterName || undefined;
  const pluginSections = usePluginPageSectionDescriptors<CharacterPageContext, CharacterSectionSlot>(
    { entityId, entityType: "character", page: "character" },
    {
      context: { entityId, entityType: "character", page: "character" },
      defaultSlot: "body",
      orderBase: 1000,
      preserveDeclaredSlot: true,
    },
  );
  const allSections = useMemo(() => [...CHARACTER_EDITOR_SECTIONS, ...pluginSections], [pluginSections]);
  const navItems = useVisibleSectionNavItems(allSections, ctx);

  if (ctx.spriteGenerationOpen) {
    return (
      <SpriteGenerationPage
        character={ctx.draft}
        name={ctx.currentCharacterName}
        onClose={ctx.closeSpriteGeneration}
        onImported={ctx.handleSpriteGenerationImported}
      />
    );
  }

  const openBatchManage =
    ctx.batchDeleteCharacters && ctx.batchExportCharacters ? () => setBatchManageOpen(true) : undefined;

  return (
    <div className={isPhone ? "page character-page character-page--mobile" : "page character-page"}>
      {isPhone ? (
        <CharacterMobileScreens ctx={ctx} onOpenBatchManage={openBatchManage} sections={allSections} />
      ) : (
        <>
          <CharacterPageHeader
            autoSaveError={ctx.autoSaveError}
            autoSavePhase={ctx.autoSavePhase}
            canCancelCreate={ctx.isCreating && ctx.data.length > 0}
            characters={ctx.data}
            exportPending={ctx.exportPending}
            identityPending={ctx.identityPending}
            importPending={ctx.importPending}
            isCreating={ctx.isCreating}
            isLoading={ctx.isLoading}
            onCancelCreate={ctx.cancelCreatingCharacter}
            onCreate={ctx.startCreatingCharacter}
            onExport={ctx.exportCurrentCharacter}
            onImport={ctx.importCharacters}
            onOpenBatchManage={openBatchManage}
            onRetryAutoSave={ctx.autoSaveRetry}
            onSave={ctx.saveDraft}
            onSelectCharacter={ctx.selectExistingCharacter}
            pendingIdentity={ctx.nameDirty || ctx.spritePrefixDirty}
            savePending={ctx.savePending}
            sectionNav={<PageSectionNav ariaLabel={t("character.title")} items={navItems} />}
            selectedName={ctx.selectedName}
          />

          <div className="settings-grid character-page__content">
            <CharacterImportGuideBanner
              guide={ctx.importGuide?.characterName === ctx.currentCharacterName ? (ctx.importGuide ?? null) : null}
              onDismiss={() => ctx.dismissImportGuide?.()}
              onOpenSpriteWorkshop={ctx.openSpriteGeneration}
            />
            <div className="character-page__top-grid">
              <PageSectionHost ctx={ctx} sections={allSections} slot="top-grid" />
            </div>
            <PageSectionHost ctx={ctx} sections={allSections} slot="body" />
          </div>
        </>
      )}

      <AlertDialog
        body={t("character.delete.confirmBody", { name: ctx.pendingDelete ?? "" })}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("common.delete")}
        onCancel={ctx.cancelDeleteCharacter}
        onConfirm={ctx.confirmDeleteCharacter}
        open={Boolean(ctx.pendingDelete)}
        title={t("character.delete.confirmTitle")}
      />

      <AlertDialog
        body={t("character.selfPersona.resetBody")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("character.selfPersona.reset")}
        onCancel={ctx.selfPersonaReset.cancel}
        onConfirm={ctx.selfPersonaReset.confirm}
        open={ctx.selfPersonaReset.open}
        pending={ctx.selfPersonaReset.pending}
        title={t("character.selfPersona.resetTitle")}
      />

      <CharacterRenameTextDialog
        onCancel={ctx.cancelPendingRenameText}
        onKeepOriginalText={ctx.confirmRenameKeepText}
        onReplaceText={ctx.confirmRenameReplaceText}
        pending={ctx.identityPending}
        preview={ctx.pendingRenameText}
      />

      {ctx.batchDeleteCharacters && ctx.batchExportCharacters ? (
        <CharacterBatchManageDialog
          characters={ctx.data}
          deletePending={ctx.identityPending || ctx.savePending}
          onBatchDelete={ctx.batchDeleteCharacters}
          onBatchExport={ctx.batchExportCharacters}
          onClose={() => setBatchManageOpen(false)}
          open={batchManageOpen}
        />
      ) : null}
    </div>
  );
}
