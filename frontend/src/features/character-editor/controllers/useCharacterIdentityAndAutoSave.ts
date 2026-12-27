import { useCallback, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { SELF_PERSONA_NAME } from "../../../shared/playerCharacterOptions";
import { useToast } from "../../../shared/ui";
import {
  SELF_PERSONA_SPRITE_PREFIX,
  buildCommittedCharacterPayload,
  buildNewCharacterPayload,
} from "../characterEditorUtils";
import { previewCharacterRenameText, type CharacterRenameTextPreview } from "../characterRenameText";
import { useCharacterAutoSave, type CharacterSavePayload } from "./useCharacterAutoSave";

export interface RenameSyncedTextBaseline {
  previousBrief: string;
  previousSetting: string;
}

interface UseCharacterIdentityAndAutoSaveOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  aiActionPending: boolean;
  autoSavePausedRef: MutableRefObject<boolean>;
  beginCharacterJob: (key: string, kind: "save") => () => void;
  busyResumeRevision: number;
  busySectionsCount: number;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  data: Character[];
  deletedCharacterKeysRef: MutableRefObject<Set<string>>;
  deletePending: boolean;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  draft: Character;
  identityMutation: {
    isPending: boolean;
    mutate: (variables: {
      character: Character;
      field: "name" | "sprite_prefix";
      originalName: string;
      sourceKey: string;
      syncedText?: RenameSyncedTextBaseline;
    }) => void;
  };
  identityMutationEpochRef: MutableRefObject<number>;
  identityPendingRef: MutableRefObject<boolean>;
  identitySavingField: "name" | "sprite_prefix" | null;
  inCreateMode: boolean;
  isCreatingRef: MutableRefObject<boolean>;
  isDraftSynced: boolean;
  selectedIsPersona: boolean;
  nameDirty: boolean;
  nameError: string;
  pendingAiActionsRef: MutableRefObject<number>;
  pendingDelete: string | null;
  pronunciationText: string;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  saveClosedCharacterRef: MutableRefObject<(key: string, payload: CharacterSavePayload) => void>;
  savePending: boolean;
  selected: Character | undefined;
  selectedCharacterKey: string;
  setDraft: Dispatch<SetStateAction<Character>>;
  setIdentitySavingField: Dispatch<SetStateAction<"name" | "sprite_prefix" | null>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setSpritePrefixError: Dispatch<SetStateAction<string>>;
  setSyncedCharacterKey: Dispatch<SetStateAction<string>>;
  spriteGenerationOpen: boolean;
  spritePrefixDirty: boolean;
  spritePrefixError: string;
  trackSave: <T>(key: string, character: Character, save: () => Promise<T>) => Promise<T>;
  upsertCharacterInCache: (character: Character, originalName?: string) => void;
}

export function useCharacterIdentityAndAutoSave({
  activeCharacterKeyRef,
  aiActionPending,
  autoSavePausedRef,
  beginCharacterJob,
  busyResumeRevision,
  busySectionsCount,
  cancelAutoSaveRef,
  data,
  deletedCharacterKeysRef,
  deletePending,
  discardAutoSaveRef,
  draft,
  identityMutation,
  identityMutationEpochRef,
  identityPendingRef,
  identitySavingField,
  inCreateMode,
  isCreatingRef,
  isDraftSynced,
  selectedIsPersona,
  nameDirty,
  nameError,
  pendingAiActionsRef,
  pendingDelete,
  pronunciationText,
  queryClient,
  restoreAutoSaveRef,
  saveClosedCharacterRef,
  savePending,
  selected,
  selectedCharacterKey,
  setDraft,
  setIdentitySavingField,
  setNameError,
  setSpritePrefixError,
  setSyncedCharacterKey,
  spriteGenerationOpen,
  spritePrefixDirty,
  spritePrefixError,
  trackSave,
  upsertCharacterInCache,
}: UseCharacterIdentityAndAutoSaveOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();

  const validateNonIdentityFields = useCallback(
    (candidate: Character): string[] => {
      const pathFields = [candidate.gpt_model_path, candidate.sovits_model_path, candidate.refer_audio_path]
        .filter(Boolean)
        .map(String);
      return [
        pathFields.some((path) => path.trim().startsWith('"') || path.trim().endsWith('"'))
          ? t("character.validation.noQuotedPaths")
          : "",
        candidate.gpt_model_path?.trim() && !candidate.gpt_model_path.trim().toLowerCase().endsWith(".ckpt")
          ? t("character.validation.gptModelExt")
          : "",
        candidate.sovits_model_path?.trim() && !candidate.sovits_model_path.trim().toLowerCase().endsWith(".pth")
          ? t("character.validation.sovitsModelExt")
          : "",
      ].filter(Boolean);
    },
    [t],
  );

  const liveNameError = useMemo(() => {
    if (!nameDirty || !selected) {
      return nameError;
    }
    const trimmed = draft.name.trim();
    if (!trimmed) {
      return t("character.validation.nameRequired");
    }
    const duplicate =
      (!selectedIsPersona && trimmed === SELF_PERSONA_NAME) ||
      data.some(
        (item) =>
          item !== selected &&
          (selected.id ? item.id !== selected.id : item.name !== selected.name) &&
          item.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
    return duplicate ? t("identity.error.duplicateName", { name: trimmed }) : "";
  }, [data, draft.name, selectedIsPersona, nameDirty, nameError, selected, t]);

  const liveSpritePrefixError = useMemo(() => {
    if (!spritePrefixDirty || !selected) {
      return spritePrefixError;
    }
    const trimmed = draft.sprite_prefix.trim();
    if (!trimmed) {
      return t("character.validation.spritePrefixRequired");
    }
    if (!/^[\x00-\x7F]+$/.test(trimmed)) {
      return t("character.validation.spritePrefixAscii");
    }
    const duplicate =
      (!selectedIsPersona && trimmed.toLowerCase() === SELF_PERSONA_SPRITE_PREFIX) ||
      data.some(
        (item) =>
          item !== selected &&
          (selected.id ? item.id !== selected.id : item.name !== selected.name) &&
          item.sprite_prefix.trim().toLowerCase() === trimmed.toLowerCase(),
      );
    return duplicate ? t("identity.error.duplicatePrefix", { prefix: trimmed }) : "";
  }, [data, draft.sprite_prefix, selectedIsPersona, selected, spritePrefixDirty, spritePrefixError, t]);

  const [pendingRenameText, setPendingRenameText] = useState<CharacterRenameTextPreview | null>(null);
  const activePendingRenameText = useMemo(
    () =>
      pendingRenameText &&
      selected &&
      !inCreateMode &&
      pendingRenameText.oldName === selected.name &&
      pendingRenameText.newName === draft.name.trim()
        ? pendingRenameText
        : null,
    [draft.name, inCreateMode, pendingRenameText, selected],
  );

  const { autoSave, currentPronunciationMap, resolveLatestSelectedCharacter } = useCharacterAutoSave({
    activeCharacterKeyRef,
    autoSavePausedRef,
    beginCharacterJob,
    cancelAutoSaveRef,
    data,
    deletedCharacterKeysRef,
    discardAutoSaveRef,
    draft,
    enabled: Boolean(
      !inCreateMode &&
      isDraftSynced &&
      !activePendingRenameText &&
      identitySavingField === null &&
      !identityMutation.isPending &&
      !savePending &&
      !deletePending &&
      !spriteGenerationOpen &&
      busySectionsCount === 0 &&
      !pendingDelete,
    ),
    isCreatingRef,
    isDraftSynced,
    pronunciationText,
    queryClient,
    rescheduleToken: busyResumeRevision,
    restoreAutoSaveRef,
    saveClosedCharacterRef,
    selected,
    setDraft,
    setSyncedCharacterKey,
    trackSave,
    upsertCharacterInCache,
    validateFields: validateNonIdentityFields,
  });

  const validateIdentityCommit = useCallback(
    (field: "name" | "sprite_prefix"): boolean => {
      if (
        !selected ||
        identitySavingField !== null ||
        identityMutation.isPending ||
        identityPendingRef.current ||
        aiActionPending ||
        pendingAiActionsRef.current > 0
      ) {
        return false;
      }
      const fieldError = field === "name" ? liveNameError : liveSpritePrefixError;
      if (fieldError) {
        showToast({ kind: "error", message: fieldError, title: t("common.validationFailed") });
        return false;
      }
      const nonIdentityErrors = validateNonIdentityFields(draft);
      if (nonIdentityErrors.length) {
        showToast({ kind: "error", message: nonIdentityErrors.join("\n"), title: t("common.validationFailed") });
        return false;
      }
      return true;
    },
    [
      aiActionPending,
      draft,
      identityMutation.isPending,
      identityPendingRef,
      identitySavingField,
      liveNameError,
      liveSpritePrefixError,
      pendingAiActionsRef,
      selected,
      showToast,
      t,
      validateNonIdentityFields,
    ],
  );

  const commitIdentityField = useCallback(
    (
      field: "name" | "sprite_prefix",
      textOverride?: {
        nextBrief: string;
        nextSetting: string;
        previousBrief: string;
        previousSetting: string;
      },
    ) => {
      if (!selected || !validateIdentityCommit(field)) {
        return;
      }
      setPendingRenameText(null);
      autoSave.discardPending();
      const latestSelected = resolveLatestSelectedCharacter() ?? selected;
      identityPendingRef.current = true;
      identityMutationEpochRef.current += 1;
      setIdentitySavingField(field);
      const effectiveDraft = textOverride
        ? { ...draft, character_brief: textOverride.nextBrief, character_setting: textOverride.nextSetting }
        : draft;
      const committed = buildCommittedCharacterPayload(effectiveDraft, currentPronunciationMap, latestSelected, {
        name: field === "name" ? draft.name.trim() : latestSelected.name,
        sprite_prefix: field === "sprite_prefix" ? draft.sprite_prefix.trim() : latestSelected.sprite_prefix,
      });
      identityMutation.mutate({
        character: selectedIsPersona && field === "name" ? { ...committed, display_name: "" } : committed,
        field,
        originalName: latestSelected.name,
        sourceKey: selectedCharacterKey,
        ...(textOverride
          ? {
              syncedText: {
                previousBrief: textOverride.previousBrief,
                previousSetting: textOverride.previousSetting,
              },
            }
          : {}),
      });
    },
    [
      autoSave,
      currentPronunciationMap,
      draft,
      identityMutation,
      identityMutationEpochRef,
      identityPendingRef,
      selectedIsPersona,
      resolveLatestSelectedCharacter,
      selected,
      selectedCharacterKey,
      setIdentitySavingField,
      validateIdentityCommit,
    ],
  );

  const confirmIdentityField = useCallback(
    (field: "name" | "sprite_prefix") => {
      if (!selected || !validateIdentityCommit(field)) {
        return;
      }
      if (field === "name") {
        const latestSelected = resolveLatestSelectedCharacter() ?? selected;
        const preview = previewCharacterRenameText(draft, latestSelected.name, draft.name.trim());
        if (preview.totalMatches > 0) {
          setPendingRenameText(preview);
          return;
        }
      }
      commitIdentityField(field);
    },
    [commitIdentityField, draft, resolveLatestSelectedCharacter, selected, validateIdentityCommit],
  );

  const cancelPendingRenameText = useCallback(() => {
    setPendingRenameText(null);
  }, []);

  const confirmRenameKeepText = useCallback(() => {
    if (!activePendingRenameText) {
      return;
    }
    commitIdentityField("name");
  }, [activePendingRenameText, commitIdentityField]);

  const confirmRenameReplaceText = useCallback(() => {
    if (!activePendingRenameText) {
      return;
    }
    commitIdentityField("name", {
      nextBrief: activePendingRenameText.nextBrief,
      nextSetting: activePendingRenameText.nextSetting,
      previousBrief: draft.character_brief ?? "",
      previousSetting: draft.character_setting,
    });
  }, [activePendingRenameText, commitIdentityField, draft.character_brief, draft.character_setting]);

  const cancelIdentityField = useCallback(
    (field: "name" | "sprite_prefix") => {
      if (!selected) {
        return;
      }
      if (field === "name") {
        setPendingRenameText(null);
        setDraft((current) => ({ ...current, name: selected.name }));
        setNameError("");
      } else {
        setDraft((current) => ({ ...current, sprite_prefix: selected.sprite_prefix }));
        setSpritePrefixError("");
      }
    },
    [selected, setDraft, setNameError, setSpritePrefixError],
  );

  const buildCharacterCreateInput = useCallback(() => {
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setNameError(t("character.validation.nameRequired"));
      showToast({
        kind: "error",
        message: t("common.fixInvalidFields"),
        title: t("common.validationFailed"),
      });
      return null;
    }
    if (
      trimmedName === SELF_PERSONA_NAME ||
      data.some((item) => item.name.trim().toLowerCase() === trimmedName.toLowerCase())
    ) {
      const duplicateError = t("identity.error.duplicateName", { name: trimmedName });
      setNameError(duplicateError);
      showToast({
        kind: "error",
        message: duplicateError,
        title: t("common.validationFailed"),
      });
      return null;
    }
    const spritePrefix = draft.sprite_prefix.trim();
    const prefixError = !spritePrefix
      ? t("character.validation.spritePrefixRequired")
      : !/^[\x00-\x7F]+$/.test(spritePrefix)
        ? t("character.validation.spritePrefixAscii")
        : spritePrefix.toLowerCase() === SELF_PERSONA_SPRITE_PREFIX ||
            data.some((item) => item.sprite_prefix.trim().toLowerCase() === spritePrefix.toLowerCase())
          ? t("identity.error.duplicatePrefix", { prefix: spritePrefix })
          : "";
    if (prefixError) {
      setSpritePrefixError(prefixError);
    }
    const validationMessages = [prefixError, ...validateNonIdentityFields(draft)].filter(Boolean);
    if (validationMessages.length) {
      showToast({
        kind: "error",
        message: validationMessages.join("\n"),
        title: t("common.validationFailed"),
      });
      return null;
    }
    return {
      character: buildNewCharacterPayload(draft, currentPronunciationMap, {
        name: trimmedName,
        sprite_prefix: spritePrefix,
      }),
      originalName: undefined,
    };
  }, [
    currentPronunciationMap,
    data,
    draft,
    setNameError,
    setSpritePrefixError,
    showToast,
    t,
    validateNonIdentityFields,
  ]);

  return {
    autoSave,
    buildCharacterCreateInput,
    cancelIdentityField,
    cancelPendingRenameText,
    confirmIdentityField,
    confirmRenameKeepText,
    confirmRenameReplaceText,
    liveNameError,
    liveSpritePrefixError,
    pendingRenameText: activePendingRenameText,
  };
}
