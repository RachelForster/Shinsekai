import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  saveBackgroundBgmTags,
  saveBackgroundImageTags,
  translateBackgroundFields,
} from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import { tagContents, numberedTags } from "../../../shared/assets/assetText";
import { TAG_PREFIX_MUSIC, TAG_PREFIX_SCENE } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import type { BackgroundTranslateResult } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import type { BackgroundPageContext, OpenBackground } from "../backgroundContext";
import { backgroundKey, bgmTagBlock, imageTagBlock, mergeTagRows, type TagBlock } from "../backgroundUtils";

interface TranslateRequest {
  /** The draft whose text was sent. */
  sent: Background;
  started: OpenBackground;
}

interface LateTranslation {
  group: Background;
  result: BackgroundTranslateResult;
  sent: Background;
}

const countRows = (tags: string) => tags.split(/\r?\n/).filter(Boolean).length;

/** Translates the rows that are still as they were sent; nothing if it is no longer clear which row is which. */
function translateRows(prefix: string, sent: TagBlock, current: TagBlock, translated: string): string | undefined {
  const isChanged = current.tags !== sent.tags || current.files.join("\n") !== sent.files.join("\n");
  const rowCount = countRows(translated);
  if (isChanged && rowCount !== sent.files.length && rowCount !== countRows(sent.tags)) {
    return undefined;
  }
  return mergeTagRows(prefix, current.files, { files: sent.files, tags: translated }, current, [sent]);
}

function translateTags(sent: Background, current: Background, result: BackgroundTranslateResult) {
  const bgmTags =
    result.bgmRowTags && result.bgmRowTags.length === sent.bgm_list.length
      ? numberedTags(TAG_PREFIX_MUSIC, result.bgmRowTags)
      : result.bgmTags;
  const images = translateRows(TAG_PREFIX_SCENE, imageTagBlock(sent), imageTagBlock(current), result.bgTags);
  const bgm = translateRows(TAG_PREFIX_MUSIC, bgmTagBlock(sent), bgmTagBlock(current), bgmTags);
  return {
    isComplete: images !== undefined && bgm !== undefined,
    tags: { bg_tags: images ?? current.bg_tags, bgm_tags: bgm ?? current.bgm_tags },
  };
}

export function useBackgroundInfoController(ctx: BackgroundPageContext) {
  const { showToast } = useToast();
  const { t } = useI18n();

  const showTranslateError = (error: unknown) =>
    showToast({
      kind: "error",
      message: error instanceof Error ? error.message : t("background.error.translateFallback"),
      title: t("background.action.aiTranslate"),
    });

  // The group is closed by now, so its tags are saved into it directly. Only the tags, so that pictures or music
  // added to it in the meantime stay; a new name needs the person's yes.
  const lateTranslationMutation = useMutation({
    mutationFn: async ({ group: { id, name }, result, sent }: LateTranslation) => {
      const listed = ctx.listedBackground(backgroundKey({ id, name }));
      if (!listed) {
        return false;
      }
      // With the text that was typed in it last, which the list may not have yet.
      const group = ctx.latestBackground(listed);
      const { isComplete, tags } = translateTags(sent, group, result);
      if (tags.bg_tags !== group.bg_tags) {
        const saved = await saveBackgroundImageTags({ bgTags: tags.bg_tags, name: listed.name });
        ctx.syncSavedBackground(saved, (current) => ({
          ...current,
          bg_tags: mergeTagRows(
            TAG_PREFIX_SCENE,
            imageTagBlock(current).files,
            { files: imageTagBlock(group).files, tags: saved.bg_tags },
            imageTagBlock(current),
            [imageTagBlock(group)],
          ),
        }));
      }
      if (tags.bgm_tags !== group.bgm_tags) {
        const saved = await saveBackgroundBgmTags({ bgmTags: tags.bgm_tags, name: listed.name });
        ctx.syncSavedBackground(saved, (current) => ({
          ...current,
          bgm_tags: mergeTagRows(
            TAG_PREFIX_MUSIC,
            current.bgm_list,
            { files: group.bgm_list, tags: saved.bgm_tags },
            bgmTagBlock(current),
            [bgmTagBlock(group)],
          ),
        }));
      }
      if (!isComplete) {
        throw new Error(t("background.error.translateFallback"));
      }
      return true;
    },
    async onMutate({ group }) {
      const lease = ctx.beginSectionBusy("background-info", group);
      await lease.settled;
      return lease;
    },
    onError(error) {
      ctx.invalidateBackgrounds();
      showTranslateError(error);
    },
    onSettled: (_data, _error, _variables, lease) => lease?.release(),
    onSuccess(isInList, { group }) {
      if (isInList) {
        showToast({ kind: "success", message: group.name, title: t("background.action.aiTranslate") });
      }
    },
  });

  const translateMutation = useMutation({
    mutationFn: ({ sent: { bg_tags: bgTags, bgm_list: bgmList, bgm_tags: bgmTags, name } }: TranslateRequest) =>
      translateBackgroundFields({ bgTags, bgmRowTags: tagContents(bgmTags, bgmList.length), bgmTags, name }),
    onError: showTranslateError,
    onSuccess(result, request) {
      if (result.error) {
        showToast({ kind: "error", message: result.error, title: t("background.action.aiTranslate") });
        return;
      }
      const { sent, started } = request;
      if (!ctx.isBackgroundOpen(started)) {
        const group = started.group && ctx.listedBackground(backgroundKey(started.group));
        if (group && !ctx.deletingNames.includes(group.name)) {
          lateTranslationMutation.mutate({ group, result, sent });
        }
        return;
      }
      ctx.patchDraft((current) => ({
        ...current,
        ...translateTags(sent, current, result).tags,
        name: current.name === sent.name ? result.name : current.name,
      }));
      if (result.name.trim()) {
        ctx.setNameError("");
      }
      if (translateTags(sent, ctx.currentDraft, result).isComplete) {
        showToast({ kind: "success", title: t("background.action.aiTranslate") });
      } else {
        showTranslateError(null);
      }
    },
  });

  const handleTranslate = useCallback(() => {
    const { bg_tags: bgTags, bgm_tags: bgmTags, name } = ctx.currentDraft;
    if (!name.trim() && !bgTags.trim() && !bgmTags.trim()) {
      showToast({
        kind: "error",
        message: t("common.fixInvalidFields"),
        title: t("common.validationFailed"),
      });
      return;
    }
    translateMutation.mutate({ sent: ctx.currentDraft, started: ctx.captureOpenBackground() });
  }, [ctx.captureOpenBackground, ctx.currentDraft, showToast, t, translateMutation]);

  return {
    handleTranslate,
    translatePending: translateMutation.isPending,
  };
}
