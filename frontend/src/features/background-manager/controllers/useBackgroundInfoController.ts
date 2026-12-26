import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  saveBackgroundBgmTags,
  saveBackgroundImageTags,
  translateBackgroundFields,
} from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import { tagContents, numberedTags } from "../../../shared/assets/assetText";
import { TAG_PREFIX_MUSIC } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import type { BackgroundTranslateInput, BackgroundTranslateResult } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import type { BackgroundPageContext, OpenBackground } from "../backgroundContext";
import { mergeSavedBackground } from "../backgroundUtils";

interface TranslateRequest {
  input: BackgroundTranslateInput;
  started: OpenBackground;
}

interface LateTranslation {
  group: Background;
  tags: Partial<Pick<Background, "bg_tags" | "bgm_tags">>;
}

function translatedTags(group: Background, result: BackgroundTranslateResult) {
  return {
    bg_tags: result.bgTags,
    bgm_tags:
      result.bgmRowTags && result.bgmRowTags.length === group.bgm_list.length
        ? numberedTags(TAG_PREFIX_MUSIC, result.bgmRowTags)
        : result.bgmTags,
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

  // Saves only the tags, so that pictures or music added to the group in the meantime stay.
  const lateTranslationMutation = useMutation({
    mutationFn: async ({ group, tags }: LateTranslation) => {
      let saved = group;
      if (tags.bg_tags !== undefined) {
        saved = await saveBackgroundImageTags({ bgTags: tags.bg_tags, name: group.name });
      }
      if (tags.bgm_tags !== undefined) {
        saved = await saveBackgroundBgmTags({ bgmTags: tags.bgm_tags, name: group.name });
      }
      return saved;
    },
    onError(error) {
      ctx.invalidateBackgrounds();
      showTranslateError(error);
    },
    onSuccess(saved, { group }) {
      ctx.syncSavedBackground(saved, (current) => mergeSavedBackground(current, group, saved), { mode: "replace" });
      showToast({ kind: "success", message: saved.name, title: t("background.action.aiTranslate") });
    },
  });

  /** The group is closed by now, so its tags are saved into it directly; a new name needs the person's yes. */
  const applyLateTranslation = ({ input, started }: TranslateRequest, result: BackgroundTranslateResult) => {
    const source = started.group;
    const saved = source && ctx.data.find((item) => (source.id ? item.id === source.id : item.name === source.name));
    if (!saved || ctx.deletingNames.includes(saved.name)) {
      return;
    }
    const group = ctx.latestBackground(saved);
    const next = translatedTags(group, result);
    const tags: LateTranslation["tags"] = {};
    // Tags that were edited after the translation started stay as they are.
    if (group.bg_tags === source.bg_tags || group.bg_tags === input.bgTags) {
      tags.bg_tags = next.bg_tags;
    }
    if (group.bgm_tags === source.bgm_tags || group.bgm_tags === input.bgmTags) {
      tags.bgm_tags = next.bgm_tags;
    }
    if (Object.keys(tags).length) {
      lateTranslationMutation.mutate({ group, tags });
    }
  };

  const translateMutation = useMutation({
    mutationFn: ({ input }: TranslateRequest) => translateBackgroundFields(input),
    onError: showTranslateError,
    onSuccess(result, request) {
      if (result.error) {
        showToast({ kind: "error", message: result.error, title: t("background.action.aiTranslate") });
        return;
      }
      if (!ctx.isBackgroundOpen(request.started)) {
        applyLateTranslation(request, result);
        return;
      }
      ctx.patchDraft((current) => ({ ...current, ...translatedTags(current, result), name: result.name }));
      if (result.name.trim()) {
        ctx.setNameError("");
      }
      showToast({ kind: "success", title: t("background.action.aiTranslate") });
    },
  });

  const handleTranslate = useCallback(() => {
    const { bg_tags: bgTags, bgm_list: bgmList, bgm_tags: bgmTags, name } = ctx.currentDraft;
    if (!name.trim() && !bgTags.trim() && !bgmTags.trim()) {
      showToast({
        kind: "error",
        message: t("common.fixInvalidFields"),
        title: t("common.validationFailed"),
      });
      return;
    }
    translateMutation.mutate({
      input: { bgTags, bgmRowTags: tagContents(bgmTags, bgmList.length), bgmTags, name },
      started: ctx.captureOpenBackground(),
    });
  }, [ctx.captureOpenBackground, ctx.currentDraft, showToast, t, translateMutation]);

  return {
    handleTranslate,
    translatePending: translateMutation.isPending,
  };
}
