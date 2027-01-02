import { useCallback, useMemo, useRef, useState } from "react";
import { useInitialPlayer } from "./playerPreference";

import type { DialogFormatOption, DialogOutputFormatId, TemplateSummary } from "../../../entities/template/repository";
import { TRANSPARENT_BACKGROUND_NAME } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import { DEFAULT_PLAYER_OPTIONS } from "../../../shared/playerCharacterOptions";
import type { CharacterPromptMode, MediaSelectionMode, MemoryMode } from "../../../shared/platform/types";
import { useMobileAccessPreference } from "../../mobile-access/useMobileAccessPreference";
import { useSemanticMediaController } from "../SemanticMediaSwitch";
import { buildSystemSyncKey } from "../templateContext";
import {
  buildDefaultTemplateScenario,
  composeTemplateContent,
  createTemplateDraft,
  DEFAULT_NEW_OUTPUT_FORMAT,
  templateGenerationKey,
} from "../templateFlow";
import { composeScenarioWithPresets, resolveSelectedPresets, toAppliedPresets } from "../userPromptPresets";
import { useTemplateRestoreEffects } from "./useTemplateRestoreEffects";
import { useTemplateSessionBehavior } from "./useTemplateSessionBehavior";
import { useTemplateSessionQueries } from "./useTemplateSessionQueries";

interface UseTemplateSessionStateOptions {
  conversationId?: string;
  createOnly: boolean;
  initialBehaviorId?: string;
}

export function useTemplateSessionState({
  conversationId,
  createOnly,
  initialBehaviorId,
}: UseTemplateSessionStateOptions) {
  const { language, t } = useI18n();
  const {
    appConfig,
    backgrounds,
    backgroundsLoaded,
    backgroundsPending,
    catalogsReady,
    characters,
    dialogFormats,
    dialogFormatsLoaded,
    dialogFormatsPending,
    effects,
    failedQuery,
    isLoading,
    launchSession,
    presetsError,
    presetsIsError,
    presetsLibrary,
    presetsLibraryReady,
    presetsPending,
    presetsSuccess,
    refetchPresets,
    sessionFetched,
    templates,
    templatesPending,
  } = useTemplateSessionQueries({ conversationId, language });

  const [selectedId, setSelectedId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [sessionDraftActive, setSessionDraftActive] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);
  /** Without a last session the first template brings the options, so that has to be there as well. */
  const optionsRestored = sessionRestored && !templatesPending;
  const [draft, setDraft] = useState<TemplateSummary>(() => createTemplateDraft(t("template.defaultName")));
  const [nameError, setNameError] = useState("");
  const [selectedCharacters, setSelectedCharacters] = useState<string[]>([]);
  const [characterPromptMode, setCharacterPromptMode] = useState<CharacterPromptMode>();
  const [primaryCharacters, setPrimaryCharacters] = useState<string[]>([]);
  const [playerCharacter, setPlayerCharacter] = useState(DEFAULT_PLAYER_OPTIONS.playerCharacter);
  const [readPlayerSpeech, setReadPlayerSpeech] = useState(DEFAULT_PLAYER_OPTIONS.readPlayerSpeech);
  const [allowPlayerDialogue, setAllowPlayerDialogue] = useState(DEFAULT_PLAYER_OPTIONS.allowPlayerDialogue);
  const effectivePlayerCharacter = selectedCharacters.includes(playerCharacter) ? playerCharacter : "";
  const playerOptions = { playerCharacter: effectivePlayerCharacter, readPlayerSpeech, allowPlayerDialogue };
  const templatePlayerOptions = {
    ...playerOptions,
    readPlayerSpeech: Boolean(effectivePlayerCharacter && readPlayerSpeech),
  };

  const [mediaSelectionMode, setMediaSelectionMode] = useState<MediaSelectionMode>("indexed");
  const [outputFormat, setOutputFormat] = useState<DialogOutputFormatId>(DEFAULT_NEW_OUTPUT_FORMAT);
  const [primaryCharacterDialogOpen, setPrimaryCharacterDialogOpen] = useState(false);
  const [characterDialogOpen, setCharacterDialogOpen] = useState(false);
  const [userPromptDialogOpen, setUserPromptDialogOpen] = useState(false);
  const [systemPromptDialogOpen, setSystemPromptDialogOpen] = useState(false);
  const [characterDialogError, setCharacterDialogError] = useState("");
  const [launchReadyAfterRoleGeneration, setLaunchReadyAfterRoleGeneration] = useState<boolean | null>(null);

  const [selectedBackgrounds, setSelectedBackgrounds] = useState<string[]>([TRANSPARENT_BACKGROUND_NAME]);
  const selectedBackground = selectedBackgrounds[0] || TRANSPARENT_BACKGROUND_NAME;
  const setSelectedBackground = useCallback((next: string | ((current: string) => string)) => {
    setSelectedBackgrounds((current) => {
      const prev = current[0] || TRANSPARENT_BACKGROUND_NAME;
      const resolved = typeof next === "function" ? next(prev) : next;
      return [resolved || TRANSPARENT_BACKGROUND_NAME];
    });
  }, []);
  const toggleSelectedBackground = useCallback((name: string) => {
    if (name === TRANSPARENT_BACKGROUND_NAME) {
      setSelectedBackgrounds([TRANSPARENT_BACKGROUND_NAME]);
      return;
    }
    setSelectedBackgrounds((current) => {
      const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
      const unique = [...new Set(next)];
      const opaque = unique.filter((item) => item !== TRANSPARENT_BACKGROUND_NAME);
      return opaque.length ? opaque : [TRANSPARENT_BACKGROUND_NAME];
    });
  }, []);
  const [selectedEffects, setSelectedEffects] = useState<string[]>([]);
  const [voiceLanguage, setVoiceLanguage] = useState("ja");
  const [useEffectPrompt, setUseEffectPrompt] = useState(true);
  const [useTranslation, setUseTranslation] = useState(true);
  const [useCg, setUseCg] = useState(false);
  const [useCot, setUseCot] = useState(false);
  const [useChoice, setUseChoice] = useState(true);
  const [useNarration, setUseNarration] = useState(true);
  const [useStat, setUseStat] = useState(true);
  const [mobileAccessEnabled] = useMobileAccessPreference();
  const [maxSpeechChars, setMaxSpeechChars] = useState(0);
  const [maxDialogItems, setMaxDialogItems] = useState(0);
  const [initSpritePath, setInitSpritePath] = useState("");
  const [showInitialSprite, setShowInitialSprite] = useState(true);
  const [memoryMode, setMemoryMode] = useState<MemoryMode>("isolated");
  const [autoOutfitSwitch, setAutoOutfitSwitch] = useState(true);
  const [initialOutfits, setInitialOutfits] = useState<Record<string, string>>({});
  const [historyPath, setHistoryPath] = useState("");
  const [roomId, setRoomId] = useState("");
  const sessionBehavior = useTemplateSessionBehavior(initialBehaviorId);
  const [systemManuallyEdited, setSystemManuallyEdited] = useState(false);
  const [manualBaseKey, setManualBaseKey] = useState("");

  const autoGenerateReadyRef = useRef(false);
  const lastAutoGeneratedKeyRef = useRef("");
  const lastAutoScenarioRef = useRef("");
  const suppressNextAutoGenerateRef = useRef(false);
  const deferredLaunchRef = useRef<boolean | null>(null);
  const systemManuallyEditedRef = useRef(systemManuallyEdited);
  systemManuallyEditedRef.current = systemManuallyEdited;

  // Keep mem0 validation active on restore even before opening SystemPromptDialog.
  const semanticMedia = useSemanticMediaController({
    checked: mediaSelectionMode === "semantic",
    onChange: (enabled) => {
      const mode: MediaSelectionMode = enabled ? "semantic" : "indexed";
      setMediaSelectionMode(mode);
      if (!enabled || systemManuallyEditedRef.current) {
        setDraft((current) => ({ ...current, mediaSelectionMode: mode }));
      }
    },
  });

  const selected = useMemo(
    () => (isCreating ? undefined : (templates.find((template) => template.id === selectedId) ?? templates[0])),
    [isCreating, selectedId, templates],
  );
  const backgroundOptions = useMemo(() => {
    const names = backgrounds.map((background) => background.name);
    const withTransparent = names.includes(TRANSPARENT_BACKGROUND_NAME)
      ? names
      : [...names, TRANSPARENT_BACKGROUND_NAME];
    if (!backgroundsLoaded) {
      const missing = selectedBackgrounds.filter((name) => name && !withTransparent.includes(name));
      if (missing.length) {
        return [...missing, ...withTransparent];
      }
    }
    return withTransparent;
  }, [backgrounds, backgroundsLoaded, selectedBackgrounds]);
  const selectedCharacterNames = useMemo(() => new Set(selectedCharacters), [selectedCharacters]);
  const selectedCharacterRecords = useMemo(
    () => characters.filter((character) => selectedCharacterNames.has(character.name)),
    [characters, selectedCharacterNames],
  );
  const characterByName = useMemo(
    () => new Map(characters.map((character) => [character.name, character])),
    [characters],
  );
  const selectedEffectNames = useMemo(() => new Set(selectedEffects), [selectedEffects]);
  const templateSelectValue = !isCreating && !sessionDraftActive ? selectedId || selected?.id || "" : "";

  const baseScenario = draft.baseScenario ?? draft.scenario ?? "";
  const resolvedSelectedPresets = useMemo(
    () =>
      resolveSelectedPresets(draft.selectedPresetIds ?? [], presetsLibrary, draft.appliedPresets ?? [], {
        libraryLoaded: presetsLibraryReady,
      }),
    [draft.appliedPresets, draft.selectedPresetIds, presetsLibrary, presetsLibraryReady],
  );
  const composedScenario = useMemo(
    () => composeScenarioWithPresets(baseScenario, resolvedSelectedPresets),
    [baseScenario, resolvedSelectedPresets],
  );
  const appliedPresetsSnapshot = useMemo(() => toAppliedPresets(resolvedSelectedPresets), [resolvedSelectedPresets]);
  const effectiveSelectedPresetIds =
    presetsLibraryReady || (draft.appliedPresets?.length ?? 0) > 0
      ? resolvedSelectedPresets.map((item) => item.id)
      : (draft.selectedPresetIds ?? []);

  const selectedCharactersKey = selectedCharacters.join("\n");
  const generationCharactersKey = templateGenerationKey({
    characters: selectedCharacters,
    characterPromptMode,
    primaryCharacters,
    mediaSelectionMode,
    ...playerOptions,
  });
  const fullSystemSyncKey = buildSystemSyncKey({
    characterKey: generationCharactersKey,
    backgroundName: selectedBackgrounds.join("\n"),
    voiceLanguage,
    useCg,
    useEffect: useEffectPrompt,
    useTranslation,
    useCot,
    useChoice,
    useNarration,
    useStat,
    maxSpeechChars,
    maxDialogItems,
    outputFormat,
  });

  useTemplateRestoreEffects({
    appConfig,
    backgroundOptions,
    backgroundsLoaded,
    characterPromptMode,
    characters,
    conversationId,
    createOnly,
    dialogFormats,
    dialogFormatsLoaded,
    fullSystemSyncKey,
    generationCharactersKey,
    initialBehaviorId,
    lastAutoGeneratedKeyRef,
    launchSession,
    maxDialogItems,
    maxSpeechChars,
    outputFormat,
    primaryCharacters,
    selected,
    selectedBackground,
    selectedBackgrounds,
    selectedCharacters,
    sessionDraftActive,
    sessionFetched,
    sessionRestored,
    setAllowPlayerDialogue,
    setAutoOutfitSwitch,
    restoreBehavior: sessionBehavior.restoreBehavior,
    setCharacterPromptMode,
    setDraft,
    setHistoryPath,
    setInitSpritePath,
    setInitialOutfits,
    setManualBaseKey,
    setMaxDialogItems,
    setMaxSpeechChars,
    setMediaSelectionMode,
    setMemoryMode,
    setNameError,
    setOutputFormat,
    setPlayerCharacter,
    setPrimaryCharacters,
    setReadPlayerSpeech,
    setRoomId,
    setSelectedBackground,
    setSelectedBackgrounds,
    setSelectedCharacters,
    setSelectedEffects,
    setSelectedId,
    setSessionDraftActive,
    setSessionRestored,
    setShowInitialSprite,
    setSystemManuallyEdited,
    setUseCg,
    setUseChoice,
    setUseCot,
    setUseEffectPrompt,
    setUseNarration,
    setUseStat,
    setUseTranslation,
    setVoiceLanguage,
    suppressNextAutoGenerateRef,
    templates,
    templatesPending,
    useCg,
    useChoice,
    useCot,
    useEffectPrompt,
    useNarration,
    useStat,
    useTranslation,
    voiceLanguage,
  });

  useInitialPlayer({
    ready: optionsRestored,
    enabled:
      !conversationId &&
      sessionBehavior.setup.characterConstraints.allowPlayerCharacter &&
      (createOnly || (!launchSession && !selected?.playerCharacter)),
    characters,
    player: playerCharacter,
    selected: selectedCharacters,
    setPlayer: setPlayerCharacter,
    setSelected: setSelectedCharacters,
    setSpeech: setReadPlayerSpeech,
  });

  const updateDraft = (patch: Partial<TemplateSummary>) => {
    setDraft((current) => {
      const next = { ...current, ...patch };
      const nextBase = String(next.baseScenario ?? next.scenario ?? "");
      const nextIds = next.selectedPresetIds ?? [];
      const nextApplied = next.appliedPresets ?? [];
      const resolved = resolveSelectedPresets(nextIds, presetsLibrary, nextApplied, {
        libraryLoaded: presetsLibraryReady,
      });
      const nextScenario =
        patch.scenario !== undefined && patch.baseScenario === undefined
          ? String(patch.scenario)
          : composeScenarioWithPresets(nextBase, resolved);
      const system = String(next.system ?? "");
      return {
        ...next,
        baseScenario: nextBase,
        scenario: nextScenario,
        content: composeTemplateContent(nextScenario, system),
      };
    });
  };

  const scenarioForSelectedCharacters = (nextCharacters = selectedCharacters, currentBase = baseScenario) => {
    const defaultScenario = buildDefaultTemplateScenario(nextCharacters, t("template.defaultScenario"));
    if (!defaultScenario) {
      if (currentBase === lastAutoScenarioRef.current) {
        return "";
      }
      return currentBase;
    }
    if (!currentBase.trim() || currentBase === lastAutoScenarioRef.current) {
      return defaultScenario;
    }
    return currentBase;
  };

  const effectiveSummaryDraft = () => ({
    ...draft,
    appliedPresets: appliedPresetsSnapshot,
    baseScenario,
    mediaSelectionMode,
    outputFormat,
    scenario: composedScenario,
    selectedPresetIds: effectiveSelectedPresetIds,
  });

  const templateOptionsState = {
    useCg,
    useChoice,
    useCot,
    useEffect: useEffectPrompt,
    useNarration,
    useStat,
    useTranslation,
  };
  const runtimeOptionsState = {
    historyPath,
    initSpritePath,
    showInitialSprite,
    maxDialogItems,
    maxSpeechChars,
    roomId,
    voiceLanguage,
  };

  return {
    activeBehavior: sessionBehavior.activeBehavior,
    allowPlayerDialogue,
    appliedPresetsSnapshot,
    autoGenerateReadyRef,
    autoOutfitSwitch,
    backgroundOptions,
    backgroundsLoaded,
    backgroundsPending,
    baseScenario,
    behaviorConfig: sessionBehavior.behaviorConfig,
    behaviorId: sessionBehavior.behaviorId,
    catalogsReady,
    characterByName,
    characterDialogError,
    characterDialogOpen,
    characterPromptMode,
    characters,
    composedScenario,
    deferredLaunchRef,
    dialogFormats,
    dialogFormatsLoaded,
    dialogFormatsPending,
    draft,
    effectivePlayerCharacter,
    effectiveSelectedPresetIds,
    effectiveSummaryDraft,
    effects,
    enableSemanticMedia: semanticMedia.enable,
    failedQuery,
    fullSystemSyncKey,
    historyPath,
    initialOutfits,
    initSpritePath,
    isCreating,
    isLoading,
    optionsRestored,
    lastAutoGeneratedKeyRef,
    lastAutoScenarioRef,
    launchReadyAfterRoleGeneration,
    launchSession,
    manualBaseKey,
    maxDialogItems,
    maxSpeechChars,
    mediaSelectionMode,
    memoryMode,
    mobileAccessEnabled,
    nameError,
    outputFormat,
    playerCharacter,
    playerOptions,
    presetsError,
    presetsIsError,
    presetsLibrary,
    presetsLibraryReady,
    presetsPending,
    presetsSuccess,
    refetchPresets,
    primaryCharacterDialogOpen,
    primaryCharacters,
    readPlayerSpeech,
    resolvedSelectedPresets,
    runtimeOptionsState,
    scenarioForSelectedCharacters,
    selectBehaviorId: sessionBehavior.selectBehaviorId,
    selected,
    selectedBackground,
    selectedBackgrounds,
    selectedCharacterRecords,
    selectedCharacters,
    selectedCharactersKey,
    selectedEffectNames,
    selectedEffects,
    selectedId,
    semanticMediaPending: semanticMedia.pending,
    sessionBehaviors: sessionBehavior.sessionBehaviors,
    sessionDraftActive,
    sessionRestored,
    setAllowPlayerDialogue,
    setAutoOutfitSwitch,
    setBehaviorConfig: sessionBehavior.setBehaviorConfig,
    setBehaviorId: sessionBehavior.setBehaviorId,
    setCharacterDialogError,
    setCharacterDialogOpen,
    setCharacterPromptMode,
    setDraft,
    setHistoryPath,
    setInitialOutfits,
    setInitSpritePath,
    setIsCreating,
    setLaunchReadyAfterRoleGeneration,
    setManualBaseKey,
    setMaxDialogItems,
    setMaxSpeechChars,
    setMediaSelectionMode,
    setMemoryMode,
    setNameError,
    setOutputFormat,
    setPlayerCharacter,
    setPrimaryCharacterDialogOpen,
    setPrimaryCharacters,
    setReadPlayerSpeech,
    setSelectedBackground,
    setSelectedBackgrounds,
    toggleSelectedBackground,
    setSelectedCharacters,
    setSelectedEffects,
    setSelectedId,
    setSessionDraftActive,
    setShowInitialSprite,
    setSystemManuallyEdited,
    setSystemPromptDialogOpen,
    setUseCg,
    setUseChoice,
    setUseCot,
    setUseEffectPrompt,
    setUseNarration,
    setUseStat,
    setUseTranslation,
    setUserPromptDialogOpen,
    setVoiceLanguage,
    setup: sessionBehavior.setup,
    showInitialSprite,
    suppressNextAutoGenerateRef,
    systemManuallyEdited,
    systemPromptDialogOpen,
    templateOptionsState,
    templatePlayerOptions,
    templateSelectValue,
    templates,
    updateDraft,
    useCg,
    useChoice,
    useCot,
    useEffectPrompt,
    useNarration,
    useStat,
    useTranslation,
    userPromptDialogOpen,
    voiceLanguage,
  };
}

export type TemplateSessionState = ReturnType<typeof useTemplateSessionState>;
