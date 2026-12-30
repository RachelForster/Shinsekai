import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  deleteSpriteVoice,
  saveSpriteVoiceText,
  saveSpriteVoiceType,
  uploadSpriteVoice,
} from "../../../entities/character/repository";
import type { Character, Sprite } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import type { SpriteVoiceType } from "../../../shared/platform/types";
import { useToast, withSectionBusy, type SectionBusyLease } from "../../../shared/ui";
import { findCatalogCharacter, requestCharacterRow } from "../characterCatalogCache";
import type { CharacterPageContext } from "../characterContext";
import { unsavedVoiceLines } from "../characterEditorUtils";
import { characterNameKey } from "../characterSelection";

const VOICE_LINE_KEY = ["character-sprite-voice-text"];
/** One after the other, because the next change can be made before the one before it is saved. */
const VOICE_CHANGES = { id: "character-sprite-voice" };

/** The voice line of one sprite, as it is sent to be saved. */
interface VoiceLine {
  index: number;
  name: string;
  text: string;
}

function characterHasGptSovitsModel(character: Character) {
  return Boolean(character.gpt_model_path?.trim() && character.sovits_model_path?.trim());
}

function spriteHasReferenceVoiceText(sprite: Sprite | undefined) {
  return Boolean(sprite?.voice_text?.trim());
}

export function resolveSpriteVoiceType(sprite: Sprite | undefined, character: Character): SpriteVoiceType {
  return (
    sprite?.voice_type ??
    (characterHasGptSovitsModel(character) && spriteHasReferenceVoiceText(sprite) ? "reference" : "fallback")
  );
}

interface UseCharacterSpriteVoiceMutationsOptions {
  ctx: CharacterPageContext;
  selectedSprite: Sprite | undefined;
  selectedSpriteIndex: number;
  setPendingVoicePaths: Dispatch<SetStateAction<Record<number, string>>>;
}

export function useCharacterSpriteVoiceMutations({
  ctx,
  selectedSprite,
  selectedSpriteIndex,
  setPendingVoicePaths,
}: UseCharacterSpriteVoiceMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const changeRow = (name: string, request: () => Promise<Character>) =>
    requestCharacterRow(queryClient, characterNameKey({ name }), request);

  const clearPendingVoicePath = (index: number, sourceKey: string) => {
    if (!ctx.isSelectionActive(sourceKey, false)) {
      return;
    }
    setPendingVoicePaths((current) => {
      const next = { ...current };
      delete next[index];
      return next;
    });
  };

  const voiceUploadMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({
        index,
        name,
        voicePath,
        voiceText,
        voiceType,
      }: {
        index: number;
        name: string;
        sourceKey: string;
        voicePath: string;
        voiceText: string;
        voiceType: SpriteVoiceType;
      }) => changeRow(name, () => uploadSpriteVoice({ name, spriteIndex: index, voicePath, voiceText, voiceType })),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
          title: t("character.sprite.uploadVoice"),
        });
      },
      onSuccess(character, variables) {
        ctx.replaceCharacterInCache(character);
        ctx.invalidateCharacters();
        clearPendingVoicePath(variables.index, variables.sourceKey);
        showToast({ kind: "success", title: t("character.sprite.uploadVoice") });
      },
    }),
  );

  const voiceTextMutation = useMutation({
    mutationKey: VOICE_LINE_KEY,
    scope: VOICE_CHANGES,
    mutationFn: async ({ index, lease, name, text }: VoiceLine & { lease: SectionBusyLease }) => {
      await lease.settled;
      return changeRow(name, () => saveSpriteVoiceText(name, index, text));
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
        title: t("character.sprite.saveVoiceText"),
      });
    },
    onSettled: (_character, _error, { lease }) => lease.release(),
    onSuccess(character) {
      ctx.replaceCharacterInCache(character);
      ctx.invalidateCharacters();
      showToast({ kind: "success", title: t("character.sprite.saveVoiceText") });
    },
  });
  /** Counted at once, for the character the line belongs to: a moment later another one may be open. */
  const saveLine = (line: VoiceLine) =>
    voiceTextMutation.mutate({ ...line, lease: ctx.beginSectionBusy("character-sprites", ctx.selectedCharacterKey) });

  const voiceTypeMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      scope: VOICE_CHANGES,
      mutationFn: ({ index, name, voiceType }: { index: number; name: string; voiceType: SpriteVoiceType }) =>
        changeRow(name, () => saveSpriteVoiceType(name, index, voiceType)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
          title: t("character.sprite.voiceType"),
        });
      },
      onSuccess: (character) => ctx.replaceCharacterInCache(character),
    }),
  );

  const voiceDeleteMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ index, name }: { index: number; name: string; sourceKey: string }) =>
        changeRow(name, () => deleteSpriteVoice(name, index)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
          title: t("character.sprite.deleteVoice"),
        });
      },
      onSuccess(character, variables) {
        ctx.replaceCharacterInCache(character);
        ctx.invalidateCharacters();
        clearPendingVoicePath(variables.index, variables.sourceKey);
        showToast({ kind: "success", title: t("character.sprite.deleteVoice") });
      },
    }),
  );

  const updateSprite = useCallback(
    (index: number, patch: Partial<Sprite>) => {
      ctx.patchDraft((current) => {
        const sprites = [...current.sprites];
        sprites[index] = { ...sprites[index], ...patch };
        return { ...current, sprites };
      });
    },
    [ctx.patchDraft],
  );

  /** Whether the server has a line, or will have it once everything that is on its way has arrived. */
  const isLineSent = useCallback(
    ({ index, name, text }: VoiceLine, savedText = "") => {
      const sent = queryClient
        .getMutationCache()
        .findAll({ mutationKey: VOICE_LINE_KEY, status: "pending" })
        .map((mutation) => mutation.state.variables as VoiceLine)
        .filter((line) => line.name === name && line.index === index);
      return text.trim() === (sent.at(-1)?.text ?? savedText).trim();
    },
    [queryClient],
  );

  const saveSelectedSpriteVoiceText = useCallback(
    (text: string) => {
      const line = { index: selectedSpriteIndex, name: ctx.currentCharacterName, text };
      if (line.name && !isLineSent(line, ctx.selected?.sprites[selectedSpriteIndex]?.voice_text)) {
        saveLine(line);
      }
    },
    [ctx.currentCharacterName, ctx.selected, isLineSent, saveLine, selectedSpriteIndex],
  );

  // A line is saved when its field loses the focus. Going back in the history takes the field away without that.
  const saveLeftLinesRef = useRef(() => {});
  useEffect(() => {
    saveLeftLinesRef.current = () => {
      const row = findCatalogCharacter(queryClient, ctx.selectedCharacterKey);
      if (!row) {
        return;
      }
      for (const typed of unsavedVoiceLines(ctx.draft, row)) {
        const line = { ...typed, name: row.name };
        if (!isLineSent(line, row.sprites[line.index].voice_text)) {
          saveLine(line);
        }
      }
    };
  });
  useEffect(() => () => saveLeftLinesRef.current(), [ctx.selectedCharacterKey]);

  const handleSpriteVoiceTypeChange = useCallback(
    (value: SpriteVoiceType) => {
      updateSprite(selectedSpriteIndex, { voice_type: value });
      if (ctx.isSavedCharacter) {
        voiceTypeMutation.mutate({
          index: selectedSpriteIndex,
          name: ctx.currentCharacterName,
          voiceType: value,
        });
      }
    },
    [ctx.currentCharacterName, ctx.isSavedCharacter, selectedSpriteIndex, updateSprite, voiceTypeMutation],
  );

  const uploadSelectedSpriteVoice = useCallback(
    (pendingPath: string) => {
      const voicePath = pendingPath.trim();
      if (!ctx.isSavedCharacter) {
        showToast({
          kind: "error",
          message: t("character.validation.nameRequired"),
          title: t("character.sprite.uploadVoice"),
        });
        return;
      }
      if (!voicePath) {
        showToast({ kind: "error", title: t("character.sprite.voiceUploadPath") });
        return;
      }
      voiceUploadMutation.mutate({
        index: selectedSpriteIndex,
        name: ctx.currentCharacterName,
        sourceKey: ctx.selectedCharacterKey,
        voicePath,
        voiceText: selectedSprite?.voice_text ?? "",
        voiceType: resolveSpriteVoiceType(selectedSprite, ctx.draft),
      });
    },
    [
      ctx.currentCharacterName,
      ctx.draft,
      ctx.isSavedCharacter,
      ctx.selectedCharacterKey,
      selectedSprite,
      selectedSpriteIndex,
      showToast,
      t,
      voiceUploadMutation,
    ],
  );

  return {
    deleteSpriteVoice: (index: number, name: string) =>
      voiceDeleteMutation.mutate({ index, name, sourceKey: ctx.selectedCharacterKey }),
    handleSpriteVoiceTypeChange,
    saveSelectedSpriteVoiceText,
    updateSprite,
    uploadSelectedSpriteVoice,
    voiceDeletePending: voiceDeleteMutation.isPending,
    voiceUploadPending: voiceUploadMutation.isPending,
  };
}
