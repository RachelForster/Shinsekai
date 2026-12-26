import { useCallback, type Dispatch, type SetStateAction } from "react";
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
import { useToast, withSectionBusy } from "../../../shared/ui";
import { requestCharacterRow } from "../characterCatalogCache";
import type { CharacterPageContext } from "../characterContext";
import { characterNameKey } from "../characterSelection";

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

  const voiceTextMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      // One after the other, because the next line can be typed before the one before it is saved.
      scope: { id: "character-sprite-voice-text" },
      mutationFn: ({ index, name, text }: { index: number; name: string; text: string }) =>
        changeRow(name, () => saveSpriteVoiceText(name, index, text)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
          title: t("character.sprite.saveVoiceText"),
        });
      },
      onSuccess(character) {
        ctx.replaceCharacterInCache(character);
        ctx.invalidateCharacters();
        showToast({ kind: "success", title: t("character.sprite.saveVoiceText") });
      },
    }),
  );

  const voiceTypeMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ index, name, voiceType }: { index: number; name: string; voiceType: SpriteVoiceType }) =>
        saveSpriteVoiceType(name, index, voiceType),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.voiceError"),
          title: t("character.sprite.voiceType"),
        });
      },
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

  const saveSelectedSpriteVoiceText = useCallback(
    (text: string) => {
      const savedText = ctx.selected?.sprites[selectedSpriteIndex]?.voice_text ?? "";
      const line = { index: selectedSpriteIndex, name: ctx.currentCharacterName, text };
      const isSending =
        voiceTextMutation.isPending && JSON.stringify(voiceTextMutation.variables) === JSON.stringify(line);
      if (line.name && text !== savedText && !isSending) {
        voiceTextMutation.mutate(line);
      }
    },
    [ctx.currentCharacterName, ctx.selected, selectedSpriteIndex, voiceTextMutation],
  );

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
