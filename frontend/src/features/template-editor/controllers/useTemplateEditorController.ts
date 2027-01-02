import { useCallback, useRef } from "react";
import { showChatSurface } from "../../../shared/desktop/chatWindow";
import { useI18n } from "../../../shared/i18n";
import {
  MAX_VISIBLE_PRESET_CHIPS,
  type SetupDraftPatch,
  type TemplateEditorContext,
  type TemplateEditorPageProps,
} from "../templateContext";
import { buildDefaultTemplateScenario } from "../templateFlow";
import { useOrdinarySetup } from "./useOrdinarySetup";
import { useTemplateGenerationController } from "./useTemplateGenerationController";
import { useTemplateLaunchController } from "./useTemplateLaunchController";
import { useTemplateSessionState } from "./useTemplateSessionState";
import { useTemplateSetupAutosave } from "./useTemplateSetupAutosave";
import { applySetupPatchToState, useTemplateSetupDefaults } from "./useTemplateSetupDefaults";

export type { TemplateEditorContext, TemplateEditorPageProps } from "../templateContext";

export function useTemplateEditorController(props: TemplateEditorPageProps): TemplateEditorContext {
  const { conversationId, createOnly = false, initialBehaviorId, initializationService } = props;
  const { t } = useI18n();
  const state = useTemplateSessionState({ conversationId, createOnly, initialBehaviorId });
  const ordinarySetup = useOrdinarySetup({ conversationId, createOnly, state });
  useTemplateSetupDefaults({ beforeDefaults: ordinarySetup.remember, conversationId, createOnly, state });
  const stateRef = useRef(state);
  stateRef.current = state;
  const applySetupDraftPatch = useCallback((patch: SetupDraftPatch) => {
    applySetupPatchToState(stateRef.current, patch, { markDraftActive: true });
  }, []);
  const generation = useTemplateGenerationController(state);
  useTemplateSetupAutosave({ conversationId, createOnly, generation, state });
  const launch = useTemplateLaunchController({
    generation,
    initializationService,
    props,
    state,
  });

  const npcCount = state.selectedCharacters.filter((name) => name !== state.effectivePlayerCharacter).length;
  const primaryCount =
    state.characterPromptMode === "full"
      ? npcCount
      : state.primaryCharacters.filter((name) => name !== state.effectivePlayerCharacter).length;
  const showRoleSummary = npcCount > 4 || (npcCount > 0 && Boolean(state.effectivePlayerCharacter));
  const roleSummaryText =
    state.characterPromptMode === "full"
      ? t("template.primaryCharacters.statusFull", { count: npcCount })
      : state.characterPromptMode === "compact"
        ? t("template.primaryCharacters.statusCompact", {
            primary: Math.min(primaryCount, npcCount),
            secondary: Math.max(0, npcCount - Math.min(primaryCount, npcCount)),
          })
        : t("template.primaryCharacters.statusPending", { count: npcCount });

  const defaultScenarioText = buildDefaultTemplateScenario(state.selectedCharacters, t("template.defaultScenario"));
  const scenarioStatusKey = !state.baseScenario.trim()
    ? ("template.bar.scenarioEmpty" as const)
    : defaultScenarioText && state.baseScenario === defaultScenarioText
      ? ("template.bar.scenarioDefault" as const)
      : ("template.bar.scenarioCustom" as const);

  const visiblePresetChips = state.resolvedSelectedPresets.slice(0, MAX_VISIBLE_PRESET_CHIPS);
  const hiddenPresetCount = Math.max(0, state.resolvedSelectedPresets.length - visiblePresetChips.length);

  const systemConfigStale = state.systemManuallyEdited && state.fullSystemSyncKey !== state.manualBaseKey;
  const enabledRulesCount = [
    state.useEffectPrompt,
    state.useTranslation,
    state.useCot,
    state.useChoice,
    state.useNarration,
    state.useStat,
  ].filter(Boolean).length;
  const systemStatusPill = state.systemManuallyEdited
    ? {
        className: systemConfigStale ? "is-warning" : "is-manual",
        label: t(systemConfigStale ? "template.bar.systemManualStale" : "template.bar.systemManual"),
      }
    : state.selectedCharacters.length === 0 && !String(state.draft.system ?? "").trim()
      ? { className: "is-pending", label: t("template.bar.systemPendingCharacters") }
      : { className: "is-auto", label: t("template.bar.systemAuto") };

  return {
    allowPlayerDialogue: state.allowPlayerDialogue,
    appliedPresetsSnapshot: state.appliedPresetsSnapshot,
    applySetupDraftPatch,
    autoOutfitSwitch: state.autoOutfitSwitch,
    backgroundOptions: state.backgroundOptions,
    baseScenario: state.baseScenario,
    behaviorConfig: state.behaviorConfig,
    behaviorId: state.behaviorId,
    catalogsPending: state.backgroundsPending || state.dialogFormatsPending,
    characterByName: state.characterByName,
    characterDialogError: state.characterDialogError,
    characterDialogOpen: state.characterDialogOpen,
    characterPromptMode: state.characterPromptMode,
    characters: state.characters,
    closeInitialization: launch.initialization.closeInitialization,
    closeMobileAccess: () => launch.setMobileAccessInfo(null),
    confirmCharacterConfig: launch.confirmCharacterConfig,
    confirmPrimaryCharacters: launch.confirmPrimaryCharacters,
    continueWithoutSmartSprite: launch.continueWithoutSmartSprite,
    conversationId,
    createOnly,
    dialogFormats: state.dialogFormats,
    dismissSmartSpriteDialog: launch.dismissSmartSpriteDialog,
    draft: state.draft,
    effectivePlayerCharacter: state.effectivePlayerCharacter,
    effects: state.effects,
    enableSmartSpriteAndLaunch: launch.enableSmartSpriteAndLaunch,
    enableSmartSpriteFromBanner: launch.enableSmartSpriteFromBanner,
    enabledRulesCount,
    ensureBriefsPending: launch.ensureBriefsMutation.isPending,
    failedQuery: state.failedQuery,
    generatePending: generation.generateMutation.isPending,
    handleConfirmSystemPrompt: generation.handleConfirmSystemPrompt,
    handleConfirmUserPrompt: generation.handleConfirmUserPrompt,
    handleLaunch: launch.handleLaunch,
    handleRegenerateFromDialog: generation.handleRegenerateFromDialog,
    launchSetup: launch.launchSetup,
    handleTemplateSelect: (nextId: string) => {
      if (!nextId) {
        return;
      }
      generation.keepTemplatePrompt();
      state.setSessionDraftActive(false);
      state.setIsCreating(false);
      state.setSelectedId(nextId);
    },
    handleVoiceLanguageChange: launch.handleVoiceLanguageChange,
    hiddenPresetCount,
    highSpriteCharacters: launch.highSpriteCharacters,
    historyPath: state.historyPath,
    initializationError: launch.initialization.initializationError,
    initializationOpen: launch.initialization.initializationOpen,
    initializationPending: launch.initialization.initializationPending,
    initializationServiceProvided: Boolean(initializationService),
    initializationTask: launch.initialization.initializationTask,
    initialOutfits: state.initialOutfits,
    initSpritePath: state.initSpritePath,
    isCreating: state.isCreating,
    isLoading: state.isLoading,
    optionsRestored: state.optionsRestored,
    launchPending: launch.launchMutation.isPending,
    maxDialogItems: state.maxDialogItems,
    maxSpeechChars: state.maxSpeechChars,
    mediaSelectionMode: state.mediaSelectionMode,
    memoryMode: state.memoryMode,
    mobileAccessInfo: launch.mobileAccessInfo,
    nameError: state.nameError,
    openCharacterDialog: () => {
      state.setCharacterDialogError("");
      state.setCharacterDialogOpen(true);
    },
    openLocalChatFromMobile: () => {
      const info = launch.mobileAccessInfo;
      launch.setMobileAccessInfo(null);
      return showChatSurface({ snapshot: info ? { runtimeMode: "react", wsUrl: info.websocketUrl } : null });
    },
    outputFormat: state.outputFormat,
    playerCharacter: state.playerCharacter,
    presetsLibrary: state.presetsLibrary,
    presetsLibraryError: state.presetsIsError,
    presetsLibraryPending: state.presetsPending,
    presetsLibraryReady: state.presetsLibraryReady,
    primaryCharacterDialogOpen: state.primaryCharacterDialogOpen,
    primaryCharacters: state.primaryCharacters,
    quickRestartOpen: launch.quickRestartOpen,
    readPlayerSpeech: state.readPlayerSpeech,
    resolvedSelectedPresets: state.resolvedSelectedPresets,
    restoreDefaultScenario: () => {
      const fallback =
        buildDefaultTemplateScenario(state.selectedCharacters, t("template.defaultScenario")) ||
        t("template.defaultScenario");
      state.setSessionDraftActive(true);
      state.updateDraft({ baseScenario: fallback });
    },
    retryPresetsLibrary: () => void state.refetchPresets(),
    roleSummaryText,
    runtimeClosing: launch.runtimeClosing,
    runtimeLaunchDisabled: launch.runtimeLaunchDisabled,
    saveLibraryPresets: (nextLibrary) => generation.savePresetsMutation.mutateAsync(nextLibrary),
    savePending: launch.saveMutation.isPending,
    savePresetsPending: generation.savePresetsMutation.isPending,
    saveTemplate: () => launch.saveMutation.mutate(),
    scenarioStatusKey,
    selectBehaviorId: (nextId) => ordinarySetup.selectBehaviorId(nextId, generation.generateMutation.isPending),
    selectedBackground: state.selectedBackground,
    selectedBackgrounds: state.selectedBackgrounds,
    selectedCharacterRecords: state.selectedCharacterRecords,
    selectedCharacters: state.selectedCharacters,
    selectedEffectNames: state.selectedEffectNames,
    sessionBehaviors: state.sessionBehaviors,
    sessionDraftActive: state.sessionDraftActive,
    sessionRestored: state.sessionRestored,
    setAutoOutfitSwitch: state.setAutoOutfitSwitch,
    setBehaviorConfig: state.setBehaviorConfig,
    setCharacterDialogOpen: state.setCharacterDialogOpen,
    setHistoryPath: state.setHistoryPath,
    setInitialOutfits: state.setInitialOutfits,
    setInitSpritePath: state.setInitSpritePath,
    setMediaSelectionMode: state.setMediaSelectionMode,
    setMemoryMode: state.setMemoryMode,
    setNameError: state.setNameError,
    setOutputFormat: state.setOutputFormat,
    setQuickRestartOpen: launch.setQuickRestartOpen,
    setSelectedBackground: state.setSelectedBackground,
    setSelectedBackgrounds: state.setSelectedBackgrounds,
    toggleSelectedBackground: state.toggleSelectedBackground,
    setSessionDraftActive: state.setSessionDraftActive,
    setShowInitialSprite: state.setShowInitialSprite,
    setSystemPromptDialogOpen: state.setSystemPromptDialogOpen,
    setUseCg: state.setUseCg,
    setUserPromptDialogOpen: state.setUserPromptDialogOpen,
    setup: state.setup,
    showInitialSprite: state.showInitialSprite,
    showRoleSummary,
    showSmartSpriteBanner: launch.showSmartSpriteBanner,
    smartSpriteDialogCharacters: launch.smartSpriteDialogCharacters,
    smartSpriteDialogManualSystem: launch.smartSpriteDialogManualSystem,
    smartSpriteDialogOpen: launch.smartSpriteDialogOpen,
    smartSpritePending: launch.smartSpritePending,
    systemConfigStale,
    systemManuallyEdited: state.systemManuallyEdited,
    systemPromptDialogOpen: state.systemPromptDialogOpen,
    systemStatusPill,
    templateSelectValue: state.templateSelectValue,
    templates: state.templates,
    toggleEffect: (name: string, checked: boolean) => {
      state.setSelectedEffects((current) =>
        checked ? [...new Set([...current, name])] : current.filter((item) => item !== name),
      );
    },
    updateDraft: state.updateDraft,
    useAllCharactersAsPrimary: launch.useAllCharactersAsPrimary,
    useCg: state.useCg,
    useChoice: state.useChoice,
    useCot: state.useCot,
    useEffectPrompt: state.useEffectPrompt,
    useNarration: state.useNarration,
    userPromptDialogOpen: state.userPromptDialogOpen,
    useStat: state.useStat,
    useTranslation: state.useTranslation,
    visiblePresetChips,
    voiceLanguage: state.voiceLanguage,
  };
}
