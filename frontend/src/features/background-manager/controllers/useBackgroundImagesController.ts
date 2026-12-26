import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  autoLabelBackgroundImages,
  deleteAllBackgroundImages,
  deleteBackgroundImage,
  saveBackgroundImageTags,
  uploadBackgroundImages,
} from "../../../entities/background/repository";
import { baseName, numberedTags, tagContents } from "../../../shared/assets/assetText";
import { TAG_PREFIX_SCENE } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import type { ImageAutoLabelResult, TaskSnapshot } from "../../../shared/platform/types";
import { useToast, withSectionBusy } from "../../../shared/ui";
import type { BackgroundJob, BackgroundPageContext } from "../backgroundContext";
import {
  backgroundDeleteDialogCopy,
  imageTagBlock,
  mergeImages,
  mergeTagRows,
  type BackgroundDeleteTarget,
} from "../backgroundUtils";

type ImageDeleteTarget = Extract<BackgroundDeleteTarget, { kind: "image" | "all-images" }>;

export function useBackgroundImagesController(ctx: BackgroundPageContext) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [bulkImageTagsOpen, setBulkImageTagsOpen] = useState(false);
  const [bulkImageTagsDraft, setBulkImageTagsDraft] = useState("");
  const [autoLabelDialogOpen, setAutoLabelDialogOpen] = useState(false);
  const [autoLabelTask, setAutoLabelTask] = useState<TaskSnapshot<ImageAutoLabelResult> | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ImageDeleteTarget | null>(null);

  useEffect(() => {
    setSelectedImageIndex(0);
  }, [ctx.selectedBackgroundKey]);

  useEffect(() => {
    setSelectedImageIndex((current) => Math.min(current, Math.max(0, ctx.currentDraft.sprites.length - 1)));
  }, [ctx.currentDraft.sprites.length]);

  useEffect(() => () => ctx.setSectionBusy("background-images:bulk-tags", false), [ctx.setSectionBusy]);

  const imageUploadMutation = useMutation(
    withSectionBusy(ctx.beginSectionTurn, "background-images", {
      mutationFn: async ({ draft, key, name, paths }: BackgroundJob & { paths: string[] }) => {
        const { former, listed } = ctx.versionsBefore({ draft, key });
        const { bg_tags: bgTags } = mergeImages(draft, listed, [listed]);
        return { former, saved: await uploadBackgroundImages({ bgTags, name: ctx.nameNow({ key, name }), paths }) };
      },
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("background.asset.uploadError"),
          title: t("background.asset.uploadImages"),
        });
      },
      onSuccess({ former, saved }) {
        ctx.syncSavedBackground(saved, (current) => mergeImages(current, saved, former));
        showToast({ kind: "success", title: t("background.asset.uploadImages") });
      },
    }),
  );

  const imageTagsSaveMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "background-images", {
      mutationFn: (request: { bgTags: string; name: string }) => saveBackgroundImageTags(request),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("background.error.saveFallback"),
          title: t("common.saveFailed"),
        });
      },
      onSuccess(background, { bgTags }) {
        ctx.syncSavedBackground(background, (current, saved) => ({
          ...current,
          bg_tags: current.bg_tags === bgTags ? saved.bg_tags : current.bg_tags,
        }));
        showToast({ kind: "success", title: t("background.action.saveImageTags") });
      },
    }),
  );

  const autoLabelMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "background-images", {
      mutationFn: async ({ draft, key, name }: BackgroundJob) => {
        const { former } = ctx.versionsBefore({ draft, key });
        return { former, result: await autoLabelBackgroundImages(name, { onTaskUpdate: setAutoLabelTask }) };
      },
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("mediaAutoLabel.error"),
          title: t("mediaAutoLabel.action"),
        });
      },
      onSuccess({ former, result }, { key }) {
        // Another group may be open by now: the labels belong to the one they were made for.
        const listed = ctx.listedBackground(key);
        if (listed) {
          const labelled = { ...listed, bg_tags: result.tags };
          ctx.syncSavedBackground(labelled, (current) => ({
            ...current,
            bg_tags: mergeTagRows(
              TAG_PREFIX_SCENE,
              imageTagBlock(current).files,
              imageTagBlock(labelled),
              imageTagBlock(current),
              former.map(imageTagBlock),
            ),
          }));
        } else {
          ctx.invalidateBackgrounds();
        }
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

  const imageDeleteMutation = useMutation(
    withSectionBusy(ctx.beginSectionTurn, "background-images", {
      mutationFn: async ({ draft, index, key, name }: BackgroundJob & { index: number }) => {
        const { former } = ctx.versionsBefore({ draft, key });
        return { former, saved: await deleteBackgroundImage(ctx.nameNow({ key, name }), index) };
      },
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("background.asset.uploadError"),
          title: t("common.remove"),
        });
      },
      onSuccess({ former, saved }) {
        ctx.syncSavedBackground(saved, (current) => mergeImages(current, saved, former), { invalidate: false });
        showToast({ kind: "success", title: t("common.remove") });
      },
    }),
  );

  const imageDeleteAllMutation = useMutation(
    withSectionBusy(ctx.beginSectionTurn, "background-images", {
      mutationFn: (job: BackgroundJob) => deleteAllBackgroundImages(ctx.nameNow(job)),
      onError(error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("background.asset.uploadError"),
          title: t("background.asset.clearImages"),
        });
      },
      onSuccess(background) {
        ctx.syncSavedBackground(
          background,
          (current, saved) => ({ ...current, bg_tags: saved.bg_tags, sprites: saved.sprites }),
          { mode: "none" },
        );
        showToast({ kind: "success", title: t("background.asset.clearImages") });
      },
    }),
  );

  const updateImageRowTag = useCallback(
    (index: number, value: string) => {
      ctx.patchActiveDraft((baseDraft) => {
        const tags = tagContents(baseDraft.bg_tags, baseDraft.sprites.length);
        tags[index] = value;
        return { ...baseDraft, bg_tags: numberedTags(TAG_PREFIX_SCENE, tags) };
      });
    },
    [ctx.patchActiveDraft],
  );

  const openBulkImageTagsDialog = useCallback(() => {
    ctx.setSectionBusy("background-images:bulk-tags", true);
    setBulkImageTagsDraft(ctx.currentDraft.bg_tags);
    setBulkImageTagsOpen(true);
  }, [ctx.currentDraft.bg_tags, ctx.setSectionBusy]);

  const confirmBulkImageTags = useCallback(() => {
    const nextTags = bulkImageTagsDraft;
    ctx.setSectionBusy("background-images:bulk-tags", false);
    setBulkImageTagsOpen(false);
    ctx.saveBulkTags("bg_tags", nextTags);
  }, [bulkImageTagsDraft, ctx.saveBulkTags, ctx.setSectionBusy]);

  const handleImageDelete = useCallback(
    (index: number) => {
      const image = ctx.currentDraft.sprites[index];
      if (!ctx.currentBackgroundName || !image) {
        showToast({ kind: "error", title: t("common.remove") });
        return;
      }
      setPendingDelete({
        filename: baseName(image.path) || `${index + 1}`,
        index,
        kind: "image",
        name: ctx.currentBackgroundName,
      });
    },
    [ctx.currentBackgroundName, ctx.currentDraft.sprites, showToast, t],
  );

  const requestClearImages = useCallback(() => {
    if (!ctx.currentBackgroundName || !ctx.currentDraft.sprites.length) {
      showToast({ kind: "error", title: t("background.asset.clearImages") });
      return;
    }
    setPendingDelete({
      count: ctx.currentDraft.sprites.length,
      kind: "all-images",
      name: ctx.currentBackgroundName,
    });
  }, [ctx.currentBackgroundName, ctx.currentDraft.sprites.length, showToast, t]);

  const handleSaveImageTags = useCallback(() => {
    if (!ctx.currentBackgroundName) {
      showToast({
        kind: "error",
        message: t("background.validation.nameRequired"),
        title: t("background.action.saveImageTags"),
      });
      return;
    }
    imageTagsSaveMutation.mutate({ bgTags: ctx.currentDraft.bg_tags, name: ctx.currentBackgroundName });
  }, [ctx.currentBackgroundName, ctx.currentDraft.bg_tags, imageTagsSaveMutation, showToast, t]);

  const handleAutoLabel = useCallback(() => {
    if (!ctx.selected) {
      return;
    }
    setAutoLabelTask(null);
    setAutoLabelDialogOpen(true);
    autoLabelMutation.mutate(ctx.captureJob());
  }, [autoLabelMutation, ctx.captureJob, ctx.selected]);

  const confirmPendingDelete = useCallback(() => {
    if (!pendingDelete) {
      return;
    }
    const target = pendingDelete;
    setPendingDelete(null);
    const job = { ...ctx.captureJob(), name: target.name };
    if (target.kind === "image") {
      imageDeleteMutation.mutate({ ...job, index: target.index });
    } else {
      imageDeleteAllMutation.mutate(job);
    }
  }, [ctx.captureJob, imageDeleteAllMutation, imageDeleteMutation, pendingDelete]);

  const imageRowTags = useMemo(
    () => tagContents(ctx.currentDraft.bg_tags, ctx.currentDraft.sprites.length),
    [ctx.currentDraft.bg_tags, ctx.currentDraft.sprites.length],
  );
  const autoLabelDisabled =
    !ctx.isSavedBackground || !ctx.currentDraft.sprites.length || !imageRowTags.some((tag) => !tag.trim());
  const pendingDeleteCopy = pendingDelete ? backgroundDeleteDialogCopy(pendingDelete, t) : null;

  return {
    autoLabelData: autoLabelMutation.data?.result ?? null,
    autoLabelDialogOpen,
    autoLabelDisabled,
    autoLabelPending: autoLabelMutation.isPending,
    autoLabelTask,
    bulkImageTagsDraft,
    bulkImageTagsOpen,
    cancelPendingDelete: () => setPendingDelete(null),
    closeAutoLabelDialog: () => setAutoLabelDialogOpen(false),
    closeBulkImageTags: () => {
      ctx.setSectionBusy("background-images:bulk-tags", false);
      setBulkImageTagsOpen(false);
    },
    confirmBulkImageTags,
    confirmPendingDelete,
    deletePending: imageDeleteMutation.isPending,
    handleAutoLabel,
    handleImageDelete,
    handleSaveImageTags,
    imageRowTags,
    openBulkImageTagsDialog,
    pendingDeleteCopy,
    pendingDeleteOpen: Boolean(pendingDelete),
    requestClearImages,
    saveTagsPending: imageTagsSaveMutation.isPending,
    selectedImageIndex,
    setBulkImageTagsDraft,
    setSelectedImageIndex,
    updateImageRowTag,
    uploadImages: (paths: string[]) => imageUploadMutation.mutate({ ...ctx.captureJob(), paths }),
    uploadPending: imageUploadMutation.isPending,
  };
}
