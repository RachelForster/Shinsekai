import { useEffect, useMemo, useRef, useState } from "react";

import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import type { ChatSnapshot, MediaSelectionMode } from "../../../shared/platform/types";
import { findHighSpriteCountCharacters } from "../smartSpriteRecommendation";
import { buildSystemSyncKey, type SetupDraftPatch } from "../templateContext";
import { templateGenerationKey } from "../templateFlow";
import type { useTemplateGenerationController } from "./useTemplateGenerationController";
import type { TemplateSessionState } from "./useTemplateSessionState";

interface PendingSmartSpriteLaunch {
  deferred?: {
    reject: (error: Error) => void;
    resolve: (snapshot: ChatSnapshot) => void;
  };
  overrides?: SetupDraftPatch;
  resetHistory: boolean;
}

interface UseSmartSpriteRecommendationOptions {
  conversationId?: string;
  generation: ReturnType<typeof useTemplateGenerationController>;
  launchCurrentDraft: (resetHistory: boolean, overrides?: SetupDraftPatch) => void;
  launchSetupWithSystem: (
    resetHistory: boolean,
    overrides?: SetupDraftPatch,
    generatedSystem?: string,
  ) => Promise<ChatSnapshot>;
  proceedLaunchWithoutSmartSpritePrompt: (resetHistory: boolean, overrides?: SetupDraftPatch) => void;
  state: TemplateSessionState;
}

export function useSmartSpriteRecommendation({
  conversationId,
  generation,
  launchCurrentDraft,
  launchSetupWithSystem,
  proceedLaunchWithoutSmartSpritePrompt,
  state,
}: UseSmartSpriteRecommendationOptions) {
  const { t } = useI18n();
  const [pendingLaunch, setPendingLaunch] = useState<PendingSmartSpriteLaunch | null>(null);
  const skipNextAfterRoleGenerationRef = useRef(false);
  const enablingFromDialogRef = useRef(false);
  const pendingDeferredRef = useRef<PendingSmartSpriteLaunch["deferred"]>(undefined);
  pendingDeferredRef.current = pendingLaunch?.deferred;
  const cancelMessageRef = useRef(t("common.cancel"));
  cancelMessageRef.current = t("common.cancel");

  useEffect(() => {
    return () => {
      pendingDeferredRef.current?.reject(new Error(cancelMessageRef.current));
      pendingDeferredRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (
      !pendingLaunch ||
      enablingFromDialogRef.current ||
      state.mediaSelectionMode !== "semantic" ||
      pendingLaunch.overrides?.mediaSelectionMode === "indexed"
    ) {
      return;
    }
    const deferred = pendingLaunch.deferred;
    setPendingLaunch(null);
    deferred?.reject(new Error(cancelMessageRef.current));
  }, [pendingLaunch, state.mediaSelectionMode]);

  const desktopOnlyHidden = isDesktopOnlyFeaturesHidden();
  const highSpriteCharacters = useMemo(
    () => findHighSpriteCountCharacters(state.selectedCharacters, state.characters),
    [state.characters, state.selectedCharacters],
  );
  const showSmartSpriteBanner =
    !desktopOnlyHidden &&
    state.setup.hasSystemPromptBlock &&
    state.mediaSelectionMode !== "semantic" &&
    highSpriteCharacters.length > 0;
  const dialogCharacters = useMemo(
    () =>
      pendingLaunch
        ? findHighSpriteCountCharacters(
            pendingLaunch.overrides?.selectedCharacters ?? state.selectedCharacters,
            state.characters,
          )
        : [],
    [pendingLaunch, state.characters, state.selectedCharacters],
  );
  const dialogSystemManuallyEdited = state.systemManuallyEdited || pendingLaunch?.overrides?.systemPrompt !== undefined;

  const resolveEffectiveMediaMode = (overrides?: SetupDraftPatch): MediaSelectionMode => {
    const matchedTemplate = overrides?.templateId
      ? state.templates.find((item) => item.id === overrides.templateId)
      : undefined;
    return overrides?.mediaSelectionMode ?? matchedTemplate?.mediaSelectionMode ?? state.mediaSelectionMode;
  };

  const shouldPromptOnLaunch = (selectedChars: readonly string[], effectiveMediaMode: MediaSelectionMode): boolean =>
    !conversationId &&
    (state.setup.hasSystemPromptBlock || state.setup.mode === "custom_page") &&
    !isDesktopOnlyFeaturesHidden() &&
    effectiveMediaMode !== "semantic" &&
    findHighSpriteCountCharacters(selectedChars, state.characters).length > 0;

  const requestLaunchPrompt = (resetHistory: boolean, overrides?: SetupDraftPatch) => {
    if (pendingDeferredRef.current) {
      pendingDeferredRef.current.reject(new Error(cancelMessageRef.current));
      pendingDeferredRef.current = undefined;
    }
    setPendingLaunch({ overrides, resetHistory });
  };

  const requestAsyncLaunchPrompt = (resetHistory: boolean, overrides?: SetupDraftPatch): Promise<ChatSnapshot> => {
    if (pendingDeferredRef.current) {
      pendingDeferredRef.current.reject(new Error(cancelMessageRef.current));
      pendingDeferredRef.current = undefined;
    }
    return new Promise<ChatSnapshot>((resolve, reject) => {
      const deferred = { reject, resolve };
      pendingDeferredRef.current = deferred;
      setPendingLaunch({ deferred, overrides, resetHistory });
    });
  };

  const markSkipNextAfterRoleGeneration = (skip: boolean) => {
    skipNextAfterRoleGenerationRef.current = skip;
  };

  const consumeSkipNextAfterRoleGeneration = () => {
    const skip = skipNextAfterRoleGenerationRef.current;
    skipNextAfterRoleGenerationRef.current = false;
    return skip;
  };

  const enableSmartSpriteFromBanner = () => {
    void state.enableSemanticMedia();
  };

  const dismissSmartSpriteDialog = () => {
    if (state.semanticMediaPending) {
      return;
    }
    const deferred = pendingLaunch?.deferred;
    pendingDeferredRef.current = undefined;
    setPendingLaunch(null);
    deferred?.reject(new Error(cancelMessageRef.current));
  };

  const continueWithoutSmartSprite = () => {
    const pending = pendingLaunch;
    if (!pending) {
      return;
    }
    pendingDeferredRef.current = undefined;
    setPendingLaunch(null);
    if (pending.deferred) {
      void launchSetupWithSystem(pending.resetHistory, { ...pending.overrides, mediaSelectionMode: "indexed" }).then(
        pending.deferred.resolve,
        pending.deferred.reject,
      );
      return;
    }
    skipNextAfterRoleGenerationRef.current = true;
    const nextOverrides =
      state.mediaSelectionMode === "indexed"
        ? pending.overrides
        : { ...pending.overrides, mediaSelectionMode: "indexed" as const };
    proceedLaunchWithoutSmartSpritePrompt(pending.resetHistory, nextOverrides);
  };

  const enableSmartSpriteAndLaunch = async () => {
    const pending = pendingLaunch;
    if (!pending) {
      return;
    }
    const targetCharacters = pending.overrides?.selectedCharacters ?? state.selectedCharacters;
    const shouldRegeneratePrompt = pending.deferred
      ? !state.systemManuallyEdited &&
        state.setup.hasSystemPromptBlock &&
        pending.overrides?.systemPrompt === undefined &&
        targetCharacters.length > 0
      : !state.systemManuallyEdited && state.setup.hasSystemPromptBlock && !pending.overrides;
    const prevAutoGeneratedKey = state.lastAutoGeneratedKeyRef.current;
    let nextBase = "";
    if (shouldRegeneratePrompt) {
      nextBase = pending.overrides?.baseScenario ?? state.scenarioForSelectedCharacters(targetCharacters);
      const nextCharKey = templateGenerationKey({
        characters: targetCharacters,
        characterPromptMode: pending.overrides?.characterPromptMode ?? state.characterPromptMode,
        primaryCharacters: pending.overrides?.primaryCharacters ?? state.primaryCharacters,
        mediaSelectionMode: "semantic",
        ...state.playerOptions,
        ...(pending.overrides?.playerCharacter !== undefined
          ? { playerCharacter: pending.overrides.playerCharacter }
          : {}),
      });
      state.lastAutoGeneratedKeyRef.current = buildSystemSyncKey({
        characterKey: nextCharKey,
        backgroundName: pending.overrides?.background ?? state.selectedBackground,
        voiceLanguage: pending.overrides?.voiceLanguage ?? state.voiceLanguage,
        useCg: pending.overrides?.useCg ?? state.useCg,
        useEffect: state.useEffectPrompt,
        useTranslation: state.useTranslation,
        useCot: state.useCot,
        useChoice: state.useChoice,
        useNarration: state.useNarration,
        useStat: state.useStat,
        maxSpeechChars: state.maxSpeechChars,
        maxDialogItems: state.maxDialogItems,
        outputFormat: pending.overrides?.outputFormat ?? state.outputFormat,
      });
    }

    enablingFromDialogRef.current = true;
    try {
      const enabled = await state.enableSemanticMedia();
      if (!enabled) {
        if (shouldRegeneratePrompt) {
          state.lastAutoGeneratedKeyRef.current = prevAutoGeneratedKey;
        }
        return;
      }

      pendingDeferredRef.current = undefined;
      setPendingLaunch(null);
      skipNextAfterRoleGenerationRef.current = true;
      if (pending.deferred) {
        const { deferred } = pending;
        if (shouldRegeneratePrompt) {
          try {
            const baseInput = generation.generationInput(nextBase, {
              mediaSelectionMode: "semantic",
              ...(pending.overrides?.outputFormat ? { outputFormat: pending.overrides.outputFormat } : {}),
            });
            const generated = await generation.generateMutation.mutateAsync({
              input: {
                ...baseInput,
                ...(pending.overrides?.background !== undefined
                  ? { backgroundName: pending.overrides.background }
                  : {}),
                ...(pending.overrides?.characterPromptMode !== undefined
                  ? { characterPromptMode: pending.overrides.characterPromptMode }
                  : {}),
                ...(pending.overrides?.playerCharacter !== undefined
                  ? { playerCharacter: pending.overrides.playerCharacter }
                  : {}),
                ...(pending.overrides?.primaryCharacters !== undefined
                  ? { primaryCharacters: pending.overrides.primaryCharacters }
                  : {}),
                ...(pending.overrides?.useCg !== undefined ? { useCg: pending.overrides.useCg } : {}),
                ...(pending.overrides?.voiceLanguage !== undefined
                  ? { voiceLanguage: pending.overrides.voiceLanguage }
                  : {}),
                characters: targetCharacters,
              },
              meta: {
                appliedPresets: state.appliedPresetsSnapshot,
                baseScenario: nextBase,
                selectedPresetIds: state.effectiveSelectedPresetIds,
              },
              previewOnly: true,
              silent: true,
            });
            const snapshot = await launchSetupWithSystem(
              pending.resetHistory,
              { ...pending.overrides, mediaSelectionMode: "semantic" },
              generated?.system,
            );
            deferred.resolve(snapshot);
          } catch (error) {
            deferred.reject(error instanceof Error ? error : new Error(String(error)));
          }
          return;
        }
        void launchSetupWithSystem(pending.resetHistory, {
          ...pending.overrides,
          mediaSelectionMode: "semantic",
        }).then(deferred.resolve, deferred.reject);
        return;
      }

      if (shouldRegeneratePrompt) {
        state.deferredLaunchRef.current = pending.resetHistory;
        generation.generateMutation.mutate({
          input: generation.generationInput(nextBase, { mediaSelectionMode: "semantic" }),
          meta: {
            appliedPresets: state.appliedPresetsSnapshot,
            baseScenario: nextBase,
            selectedPresetIds: state.effectiveSelectedPresetIds,
          },
          silent: true,
        });
        return;
      }
      launchCurrentDraft(pending.resetHistory, { ...pending.overrides, mediaSelectionMode: "semantic" });
    } finally {
      enablingFromDialogRef.current = false;
    }
  };

  return {
    consumeSkipNextAfterRoleGeneration,
    continueWithoutSmartSprite,
    dialogCharacters,
    dialogSystemManuallyEdited,
    dismissSmartSpriteDialog,
    enableSmartSpriteAndLaunch,
    enableSmartSpriteFromBanner,
    highSpriteCharacters,
    markSkipNextAfterRoleGeneration,
    requestAsyncLaunchPrompt,
    requestLaunchPrompt,
    resolveEffectiveMediaMode,
    shouldPromptOnLaunch,
    showSmartSpriteBanner,
    smartSpriteDialogOpen: Boolean(pendingLaunch),
    smartSpritePending: state.semanticMediaPending,
  };
}
