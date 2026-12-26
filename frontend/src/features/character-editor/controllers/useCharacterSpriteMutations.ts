import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  autoLabelCharacterSprites,
  deleteAllCharacterSprites,
  deleteCharacterSprite,
  saveCharacter,
  saveCharacterEmotionTags,
  saveCharacterSpriteGroups,
  uploadCharacterSprites,
} from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import type { ImageAutoLabelResult, TaskSnapshot } from "../../../shared/platform/types";
import { useToast, withSectionBusy } from "../../../shared/ui";
import type { SpriteGroupsPatch } from "../CharacterSpritesSection";
import { findCatalogCharacter, requestCharacterRow } from "../characterCatalogCache";
import type { CharacterPageContext } from "../characterContext";
import { characterNameKey } from "../characterSelection";

/** The character that a request is made for; the page may show another one when the reply arrives. */
export interface CharacterRequestSource {
  key: string;
  name: string;
}

/**
 * Changes to the open character's sprites. Each reply goes into the character list under the character it was asked
 * for, and reaches the draft from there.
 */
export function useCharacterSpriteMutations(
  ctx: CharacterPageContext,
  { onPortraitCropSaved }: { onPortraitCropSaved: () => void },
) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const changeRow = (name: string, request: () => Promise<Character>) =>
    requestCharacterRow(queryClient, characterNameKey({ name }), request);
  const [autoLabelDialogOpen, setAutoLabelDialogOpen] = useState(false);
  const [autoLabelTask, setAutoLabelTask] = useState<TaskSnapshot<ImageAutoLabelResult> | null>(null);
  const spriteUploadMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: async ({
        character,
        emotionTags,
        group,
        paths,
        saveFirst,
      }: {
        character: Character;
        emotionTags: string;
        group?: string;
        paths: string[];
        saveFirst: boolean;
        sourceKey: string;
      }) => {
        const saved = saveFirst ? await saveCharacter(character) : character;
        return changeRow(saved.name, () =>
          uploadCharacterSprites({
            emotionTags,
            ...(group ? { group } : {}),
            name: saved.name,
            paths,
          }),
        );
      },
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("character.sprite.uploadImages"),
        });
      },
      onSuccess(character, variables) {
        ctx.applyUploadedCharacter(character, {
          saveFirst: variables.saveFirst,
          sent: variables.character,
          sourceKey: variables.sourceKey,
        });
        showToast({ kind: "success", title: t("character.sprite.uploadImages") });
      },
    }),
  );

  const emotionTagsMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ emotionTags, name }: { emotionTags: string; name: string }) =>
        changeRow(name, () => saveCharacterEmotionTags(name, emotionTags)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("character.sprite.saveTags"),
        });
      },
      onSuccess(character) {
        ctx.replaceCharacterInCache(character);
        ctx.invalidateCharacters();
        showToast({ kind: "success", title: t("character.sprite.saveTags") });
      },
    }),
  );

  const autoLabelMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ name }: CharacterRequestSource) =>
        autoLabelCharacterSprites(name, {
          onTaskUpdate: setAutoLabelTask,
        }),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("mediaAutoLabel.error"),
          title: t("mediaAutoLabel.action"),
        });
      },
      onSuccess(result, { key }) {
        ctx.updateCharacterInCache(key, { emotion_tags: result.tags });
        ctx.invalidateCharacters();
        showToast({
          kind: result.failedCount ? "info" : "success",
          message: t("mediaAutoLabel.complete", {
            annotated: result.annotatedCount,
            failed: result.failedCount,
            skipped: result.skippedCount,
          }),
          title: t("mediaAutoLabel.action"),
        });
      },
    }),
  );

  const spriteDeleteMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ index, name }: { index: number; name: string }) =>
        changeRow(name, () => deleteCharacterSprite(name, index)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("common.remove"),
        });
      },
      onSuccess(character) {
        ctx.replaceCharacterInCache(character);
        showToast({ kind: "success", title: t("common.remove") });
      },
    }),
  );

  const spriteDeleteAllMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: (name: string) => changeRow(name, () => deleteAllCharacterSprites(name)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("character.sprite.clear"),
        });
      },
      onSuccess(character) {
        ctx.replaceCharacterInCache(character);
        ctx.invalidateCharacters();
        showToast({ kind: "success", title: t("character.sprite.clear") });
      },
    }),
  );

  const spriteGroupsMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: ({ name, patch }: { name: string; patch: SpriteGroupsPatch }) =>
        changeRow(name, () => saveCharacterSpriteGroups({ name, ...patch })),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("common.saveFailed"),
        });
      },
      onSuccess(character) {
        ctx.replaceCharacterInCache(character);
        showToast({ kind: "success", title: t("spriteGroup.savedToast") });
      },
    }),
  );

  const portraitCropMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-sprites", {
      mutationFn: async ({ nextCharacter, sourceKey }: { nextCharacter: Character; sourceKey: string }) => {
        await ctx.whenSavesEnd(sourceKey);
        // Read only now: a save that was still running when the crop was confirmed has changed the row since.
        const saved = findCatalogCharacter(queryClient, sourceKey) ?? nextCharacter;
        const { relation_graph: _omittedRelationGraph, ...base } = structuredClone(saved);
        const editedByPath = new Map(nextCharacter.sprites.map((sprite) => [sprite.path, sprite.portrait_crop]));
        base.portrait_crop = nextCharacter.portrait_crop;
        base.sprites = base.sprites.map((sprite, index) => {
          const editedCrop = editedByPath.has(sprite.path)
            ? editedByPath.get(sprite.path)
            : nextCharacter.sprites[index]?.portrait_crop;
          return {
            ...sprite,
            portrait_crop: editedCrop,
          };
        });
        return changeRow(base.name, () => saveCharacter(base, base.name));
      },
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("character.sprite.imageError"),
          title: t("character.sprite.portraitCropTitle"),
        });
      },
      onSuccess(character, { sourceKey }) {
        ctx.replaceCharacterInCache(character);
        if (ctx.isSelectionActive(sourceKey, false)) {
          onPortraitCropSaved();
        }
        showToast({ kind: "success", title: t("character.sprite.portraitCropSaved") });
      },
    }),
  );

  return {
    autoLabelData: autoLabelMutation.data ?? null,
    autoLabelDialogOpen,
    autoLabelMutation,
    autoLabelTask,
    closeAutoLabelDialog: () => setAutoLabelDialogOpen(false),
    emotionTagsMutation,
    portraitCropMutation,
    setAutoLabelDialogOpen,
    setAutoLabelTask,
    spriteDeleteAllMutation,
    spriteDeleteMutation,
    spriteGroupsMutation,
    spriteUploadMutation,
  };
}
