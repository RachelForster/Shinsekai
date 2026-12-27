import { useI18n } from "../../shared/i18n";
import type { PluginSessionBehaviorContribution } from "../../shared/platform/types";
import { useIframeLoadingState } from "../../shared/plugin/useIframeLoadingState";
import { EmptyState, SkeletonLoader } from "../../shared/ui";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { MobileAccessDialog } from "../mobile-access/MobileAccessDialog";
import { CharacterConfigDialog } from "./CharacterConfigDialog";
import { PrimaryCharacterDialog } from "./PrimaryCharacterDialog";
import { SmartSpriteRecommendDialog } from "./SmartSpriteRecommendDialog";
import { TemplatePageFooter } from "./TemplatePageFooter";
import { UserPromptPresetsDialog } from "./UserPromptPresetsDialog";
import { usePluginSetupBridge } from "./controllers/usePluginSetupBridge";
import { useTemplateEditorController, type TemplateEditorPageProps } from "./controllers/useTemplateEditorController";
import "./TemplateEditorPage.css";
import "./PluginSessionSetupHost.css";

export interface PluginSessionSetupHostProps extends TemplateEditorPageProps {
  behavior: PluginSessionBehaviorContribution;
}

export function PluginSessionSetupHost({ behavior, ...editorProps }: PluginSessionSetupHostProps) {
  const { t } = useI18n();
  const ctx = useTemplateEditorController({
    ...editorProps,
    initialBehaviorId: editorProps.initialBehaviorId || behavior.behaviorId,
  });
  const frontendUrl = behavior.setup?.frontendUrl ?? "";
  const minHeight = Math.max(240, behavior.setup?.minHeight ?? 560);
  const bridge = usePluginSetupBridge({
    behavior,
    conversationTitle: editorProps.conversationTitle,
    ctx,
    frontendUrl,
  });
  const { isLoaded, markLoaded } = useIframeLoadingState(bridge.src, bridge.iframeRef);

  return (
    <div className="page template-page plugin-setup-page">
      {frontendUrl && bridge.src ? (
        <section
          className="plugin-setup-page__frame-wrap"
          data-iframe-loaded={isLoaded ? "true" : "false"}
          // As on the ordinary page, nothing can be chosen until the last options are back.
          {...(ctx.optionsRestored ? undefined : { inert: "" })}
        >
          {!isLoaded ? (
            <SkeletonLoader className="plugin-setup-page__skeleton" label={t("plugin.page.loading")} variant="page" />
          ) : null}
          <iframe
            className={`plugin-setup-page__frame${!isLoaded ? " plugin-setup-page__frame--loading" : ""}`}
            onLoad={() => {
              markLoaded();
              bridge.onFrameLoad();
            }}
            ref={bridge.iframeRef}
            sandbox="allow-forms allow-same-origin allow-scripts"
            src={bridge.src}
            style={{ minHeight: `${minHeight}px` }}
            title={behavior.name || behavior.behaviorId}
          />
        </section>
      ) : (
        <EmptyState title={t("template.setup.customPageUnavailable")} />
      )}

      {ctx.setup.showLaunchFooter ? <TemplatePageFooter ctx={ctx} /> : null}

      <CharacterConfigDialog
        allowPlayerCharacter={ctx.setup.characterConstraints.allowPlayerCharacter}
        allowPlayerDialogue={ctx.allowPlayerDialogue}
        characterPromptMode={ctx.characterPromptMode}
        characters={ctx.characters}
        error={ctx.characterDialogError}
        onClose={bridge.cancelCharacterPicker}
        onConfirm={bridge.confirmCharacterPicker}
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
        onClose={bridge.cancelPresetPicker}
        onConfirm={bridge.confirmPresetPicker}
        onRetryLibrary={ctx.retryPresetsLibrary}
        onSaveLibrary={ctx.saveLibraryPresets}
        open={ctx.userPromptDialogOpen}
        savingLibrary={ctx.savePresetsPending}
        selectedPresetIds={ctx.draft.selectedPresetIds ?? []}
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
    </div>
  );
}
