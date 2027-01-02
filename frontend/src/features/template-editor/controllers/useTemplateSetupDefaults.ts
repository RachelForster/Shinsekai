import { useEffect, useRef } from "react";

import type { TemplateSummary } from "../../../entities/template/repository";
import { TRANSPARENT_BACKGROUND_NAME } from "../../../shared/constants";
import type { InitialOutfitValue, PluginSetupDefaults, TemplateLaunchSession } from "../../../shared/platform/types";
import { characterOutfitGroups, type SetupDraftPatch } from "../templateContext";
import {
  buildTemplateLaunchSession,
  buildTemplateSummary,
  DEFAULT_NEW_OUTPUT_FORMAT,
  FALLBACK_DIALOG_FORMATS,
  LEGACY_OUTPUT_FORMAT,
  normalizeTemplateSummary,
  resolveSupportedOutputFormat,
} from "../templateFlow";
import { composeScenarioWithPresets, resolveSelectedPresets, toAppliedPresets } from "../userPromptPresets";
import type { TemplateSessionState } from "./useTemplateSessionState";

export function applySetupPatchToState(
  state: TemplateSessionState,
  patch: SetupDraftPatch,
  options: { markDraftActive?: boolean } = {},
): void {
  const { markDraftActive = true } = options;
  const allowPlayerCharacter = state.setup.characterConstraints.allowPlayerCharacter;
  let draftPatch: Partial<TemplateSummary> = {};
  let touchedDraft = false;

  if (patch.templateId !== undefined) {
    const matched = state.templates.find((item) => item.id === patch.templateId);
    if (matched) {
      state.setIsCreating(false);
      state.setSelectedId(matched.id);
      if (!markDraftActive) {
        state.setSessionDraftActive(false);
      } else {
        const cloned = normalizeTemplateSummary(structuredClone(matched));
        draftPatch = { ...cloned, ...draftPatch };
        state.setOutputFormat(cloned.outputFormat ?? "json_v1");
        state.setMediaSelectionMode(cloned.mediaSelectionMode ?? "indexed");
        touchedDraft = true;
      }
    }
  }
  if (patch.selectedCharacters !== undefined) {
    state.setSelectedCharacters([...patch.selectedCharacters]);
  }
  if (patch.characterPromptMode !== undefined) {
    state.setCharacterPromptMode(patch.characterPromptMode);
  }
  if (patch.primaryCharacters !== undefined) {
    state.setPrimaryCharacters([...patch.primaryCharacters]);
  }
  if (patch.playerCharacter !== undefined) {
    state.setPlayerCharacter(allowPlayerCharacter ? patch.playerCharacter : "");
  } else if (!allowPlayerCharacter) {
    state.setPlayerCharacter("");
  }
  if (patch.outputFormat !== undefined) {
    state.setOutputFormat(patch.outputFormat);
    draftPatch.outputFormat = patch.outputFormat;
    touchedDraft = true;
  }
  if (patch.mediaSelectionMode !== undefined) {
    state.setMediaSelectionMode(patch.mediaSelectionMode);
    draftPatch.mediaSelectionMode = patch.mediaSelectionMode;
    touchedDraft = true;
  }
  if (patch.memoryMode !== undefined) {
    state.setMemoryMode(patch.memoryMode);
  }
  if (
    patch.background !== undefined &&
    (!state.backgroundsLoaded || state.backgroundOptions.includes(patch.background))
  ) {
    state.setSelectedBackground(patch.background);
  }
  if (patch.useCg !== undefined) {
    state.setUseCg(Boolean(patch.useCg));
  }
  if (patch.showInitialSprite !== undefined) {
    state.setShowInitialSprite(Boolean(patch.showInitialSprite));
  }
  if (patch.autoOutfitSwitch !== undefined) {
    state.setAutoOutfitSwitch(Boolean(patch.autoOutfitSwitch));
  }
  if (patch.voiceLanguage !== undefined) {
    state.setVoiceLanguage(patch.voiceLanguage);
  }
  if (patch.baseScenario !== undefined) {
    draftPatch.baseScenario = patch.baseScenario;
    touchedDraft = true;
  }
  if (patch.selectedPresetIds !== undefined) {
    const ids = [...patch.selectedPresetIds];
    draftPatch.selectedPresetIds = ids;
    if (state.presetsLibraryReady) {
      const presetMap = new Map(state.presetsLibrary.presets.map((item) => [item.id, item]));
      draftPatch.appliedPresets = toAppliedPresets(
        ids.map((id) => presetMap.get(id)).filter((item): item is NonNullable<typeof item> => Boolean(item)),
      );
    }
    touchedDraft = true;
  }
  if (patch.systemPrompt !== undefined) {
    state.suppressNextAutoGenerateRef.current = true;
    state.setSystemManuallyEdited(true);
    draftPatch.system = patch.systemPrompt;
    touchedDraft = true;
  }
  if (patch.behaviorConfig !== undefined) {
    state.setBehaviorConfig({ ...patch.behaviorConfig });
  }
  if (touchedDraft) {
    if (markDraftActive) {
      state.setSessionDraftActive(true);
    }
    state.updateDraft(draftPatch);
  }
}

export function setupDefaultsToPatch(defaults: PluginSetupDefaults): SetupDraftPatch {
  return {
    ...(defaults.autoOutfitSwitch !== undefined ? { autoOutfitSwitch: defaults.autoOutfitSwitch } : {}),
    ...(defaults.background !== undefined ? { background: defaults.background } : {}),
    ...(defaults.baseScenario !== undefined ? { baseScenario: defaults.baseScenario } : {}),
    ...(defaults.mediaSelectionMode !== undefined ? { mediaSelectionMode: defaults.mediaSelectionMode } : {}),
    ...(defaults.memoryMode !== undefined ? { memoryMode: defaults.memoryMode } : {}),
    ...(defaults.outputFormat !== undefined ? { outputFormat: defaults.outputFormat } : {}),
    ...(defaults.showInitialSprite !== undefined ? { showInitialSprite: defaults.showInitialSprite } : {}),
    ...(defaults.systemPrompt !== undefined ? { systemPrompt: defaults.systemPrompt } : {}),
    ...(defaults.templateId !== undefined ? { templateId: defaults.templateId } : {}),
    ...(defaults.useCg !== undefined ? { useCg: defaults.useCg } : {}),
  };
}

export function useTemplateSetupDefaults(options: {
  /** Runs while the page still holds the options from before the plugin mode's own. */
  beforeDefaults?: () => void;
  conversationId?: string;
  createOnly: boolean;
  state: TemplateSessionState;
}) {
  const { beforeDefaults, conversationId, createOnly, state } = options;
  const appliedBehaviorRef = useRef("");
  const skippedInitialRestoreRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const { activeBehavior, behaviorId, launchSession, sessionRestored, setup } = state;
  const hasLaunchSession = Boolean(launchSession);
  const launchSessionBehaviorId = String(launchSession?.behaviorId ?? "").trim();

  useEffect(() => {
    if (!sessionRestored) {
      return;
    }
    if (!behaviorId) {
      appliedBehaviorRef.current = "";
      return;
    }
    if (!activeBehavior || activeBehavior.behaviorId !== behaviorId) {
      return;
    }
    if (!skippedInitialRestoreRef.current) {
      skippedInitialRestoreRef.current = true;
      const isRestoredBehaviorSession =
        Boolean(conversationId) || (!createOnly && hasLaunchSession && launchSessionBehaviorId === behaviorId);
      if (isRestoredBehaviorSession) {
        appliedBehaviorRef.current = behaviorId;
        return;
      }
    }
    if (appliedBehaviorRef.current === behaviorId) {
      return;
    }
    appliedBehaviorRef.current = behaviorId;
    beforeDefaults?.();
    const current = stateRef.current;
    const patch = setupDefaultsToPatch(setup.defaults);
    if (Object.keys(patch).length > 0) {
      applySetupPatchToState(current, patch, {
        markDraftActive:
          patch.templateId === undefined || patch.baseScenario !== undefined || patch.systemPrompt !== undefined,
      });
    }
    if (!setup.characterConstraints.allowPlayerCharacter) {
      current.setPlayerCharacter("");
    }
  }, [
    activeBehavior,
    beforeDefaults,
    behaviorId,
    conversationId,
    createOnly,
    hasLaunchSession,
    launchSessionBehaviorId,
    sessionRestored,
    setup.characterConstraints.allowPlayerCharacter,
    setup.defaults,
  ]);
}

export function resolveLaunchInputsWithOverrides(
  state: TemplateSessionState,
  options: { createOnly: boolean; overrides?: SetupDraftPatch },
): { session: TemplateLaunchSession; template: TemplateSummary } {
  const { createOnly, overrides } = options;
  const matchedTemplate = overrides?.templateId
    ? state.templates.find((item) => item.id === overrides.templateId)
    : undefined;
  const baseSummary = matchedTemplate
    ? normalizeTemplateSummary(structuredClone(matchedTemplate))
    : state.effectiveSummaryDraft();
  const selectedCharacters = overrides?.selectedCharacters
    ? [...overrides.selectedCharacters]
    : state.selectedCharacters;
  const rawPlayer = overrides?.playerCharacter !== undefined ? overrides.playerCharacter : state.playerCharacter;
  const allowPlayer = state.setup.characterConstraints.allowPlayerCharacter;
  const playerCharacter = allowPlayer && selectedCharacters.includes(rawPlayer) ? rawPlayer : "";
  const characterPromptMode = overrides?.characterPromptMode ?? state.characterPromptMode ?? "full";
  const primaryCharacters = overrides?.primaryCharacters
    ? [...overrides.primaryCharacters]
    : characterPromptMode === "compact"
      ? state.primaryCharacters
      : selectedCharacters;
  const baseScenario =
    overrides?.baseScenario !== undefined
      ? overrides.baseScenario
      : matchedTemplate
        ? (baseSummary.baseScenario ?? baseSummary.scenario ?? "")
        : state.baseScenario;
  const selectedPresetIds =
    overrides?.selectedPresetIds !== undefined
      ? [...overrides.selectedPresetIds]
      : matchedTemplate
        ? (baseSummary.selectedPresetIds ?? [])
        : state.effectiveSelectedPresetIds;
  const resolvedPresets =
    overrides?.selectedPresetIds !== undefined || matchedTemplate
      ? resolveSelectedPresets(selectedPresetIds, state.presetsLibrary, baseSummary.appliedPresets ?? [], {
          libraryLoaded: state.presetsLibraryReady,
        })
      : state.resolvedSelectedPresets;
  const appliedPresets =
    overrides?.selectedPresetIds !== undefined || matchedTemplate
      ? toAppliedPresets(resolvedPresets)
      : state.appliedPresetsSnapshot;
  const composedScenario = composeScenarioWithPresets(baseScenario, resolvedPresets);
  const rawOutputFormat =
    overrides?.outputFormat ?? (matchedTemplate ? matchedTemplate.outputFormat : undefined) ?? state.outputFormat;
  const outputFormatFallback =
    state.sessionDraftActive || !state.selected ? DEFAULT_NEW_OUTPUT_FORMAT : LEGACY_OUTPUT_FORMAT;
  const outputFormat = resolveSupportedOutputFormat(
    rawOutputFormat,
    state.dialogFormatsLoaded ? state.dialogFormats : FALLBACK_DIALOG_FORMATS,
    outputFormatFallback,
  );
  const rawBackgrounds = overrides?.background !== undefined ? [overrides.background] : state.selectedBackgrounds;
  const filteredBackgrounds = state.backgroundsLoaded
    ? rawBackgrounds.filter((name) => state.backgroundOptions.includes(name))
    : [];
  const backgroundNames = filteredBackgrounds.length ? filteredBackgrounds : [TRANSPARENT_BACKGROUND_NAME];
  const backgroundName = backgroundNames[0];
  const mediaSelectionMode =
    overrides?.mediaSelectionMode ??
    (matchedTemplate ? matchedTemplate.mediaSelectionMode : undefined) ??
    state.mediaSelectionMode;
  const summaryDraft: TemplateSummary = {
    ...baseSummary,
    appliedPresets,
    baseScenario,
    mediaSelectionMode,
    outputFormat,
    scenario: composedScenario,
    selectedPresetIds,
    ...(overrides?.systemPrompt !== undefined ? { system: overrides.systemPrompt } : {}),
  };
  const selectedCharSet = new Set(selectedCharacters);
  const filteredInitialOutfits: Record<string, InitialOutfitValue> = {};
  for (const character of state.characters) {
    if (!selectedCharSet.has(character.name)) {
      continue;
    }
    const chosen = state.initialOutfits[character.name]?.trim();
    if (chosen && characterOutfitGroups(character).includes(chosen)) {
      filteredInitialOutfits[character.name] = chosen;
    }
  }
  const effectiveRuntime = {
    ...(createOnly ? { ...state.runtimeOptionsState, historyPath: "" } : state.runtimeOptionsState),
    ...(overrides?.showInitialSprite !== undefined ? { showInitialSprite: overrides.showInitialSprite } : {}),
    ...(overrides?.voiceLanguage !== undefined ? { voiceLanguage: overrides.voiceLanguage } : {}),
  };
  const useCg = overrides?.useCg ?? state.useCg;
  const template: TemplateSummary = {
    ...buildTemplateSummary(summaryDraft),
    ...state.templatePlayerOptions,
    playerCharacter,
    readPlayerSpeech: Boolean(playerCharacter && state.readPlayerSpeech),
  };
  const session = buildTemplateLaunchSession({
    appliedPresets,
    autoOutfitSwitch: overrides?.autoOutfitSwitch ?? state.autoOutfitSwitch,
    backgroundName,
    backgroundNames,
    baseScenario,
    behaviorConfig: overrides?.behaviorConfig ? { ...overrides.behaviorConfig } : state.behaviorConfig,
    behaviorId: state.behaviorId,
    characterPromptMode,
    draft: summaryDraft,
    effectNames: state.selectedEffects,
    initialOutfits: filteredInitialOutfits,
    mediaSelectionMode,
    memoryMode: overrides?.memoryMode ?? state.memoryMode,
    mobileAccessEnabled: state.mobileAccessEnabled,
    options: { ...state.templateOptionsState, useCg },
    outputFormat,
    playerCharacter,
    primaryCharacters,
    readPlayerSpeech: Boolean(playerCharacter && state.readPlayerSpeech),
    allowPlayerDialogue: state.allowPlayerDialogue,
    runtime: effectiveRuntime,
    selectedCharacters,
    selectedPresetIds,
    selectedTemplateId: matchedTemplate?.id ?? state.selectedId,
    systemManuallyEdited: state.systemManuallyEdited || overrides?.systemPrompt !== undefined,
  });
  return { session, template };
}
