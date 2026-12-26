import { useI18n } from "../../shared/i18n";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { MobileAccessDialog } from "../mobile-access/MobileAccessDialog";
import { CharacterConfigDialog } from "../template-editor/CharacterConfigDialog";
import { PrimaryCharacterDialog } from "../template-editor/PrimaryCharacterDialog";
import { SmartSpriteRecommendDialog } from "../template-editor/SmartSpriteRecommendDialog";
import { SystemPromptDialog } from "../template-editor/SystemPromptDialog";
import { UserPromptPresetsDialog } from "../template-editor/UserPromptPresetsDialog";
import type { TemplateEditorContext } from "../template-editor/templateContext";

/** The template editor's own dialogs, opened from the phone's setup rows. */
export function MobileNormalChatDialogs({ ctx }: { ctx: TemplateEditorContext }) {
  const { t } = useI18n();

  return (
    <>
      <CharacterConfigDialog
        allowPlayerCharacter={ctx.setup.characterConstraints.allowPlayerCharacter}
        allowPlayerDialogue={ctx.allowPlayerDialogue}
        characterPromptMode={ctx.characterPromptMode}
        characters={ctx.characters}
        error={ctx.characterDialogError}
        onClose={() => ctx.setCharacterDialogOpen(false)}
        onConfirm={ctx.confirmCharacterConfig}
        open={ctx.characterDialogOpen}
        pending={ctx.ensureBriefsPending}
        playerCharacter={ctx.effectivePlayerCharacter}
        primaryCharacters={ctx.primaryCharacters}
        readPlayerSpeech={ctx.readPlayerSpeech}
        selectedCharacters={ctx.selectedCharacters}
      />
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
    </>
  );
}
