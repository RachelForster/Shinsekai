import type { Background } from "../../entities/config/types";
import { suggestUniqueSpritePrefix } from "../../shared/assets/spritePrefix";
import type { MessageKey } from "../../shared/i18n";

export type BackgroundDeleteTarget =
  | { kind: "background"; name: string }
  | { filename: string; index: number; kind: "image"; name: string }
  | { count: number; kind: "all-images"; name: string }
  | { filename: string; index: number; kind: "bgm"; name: string }
  | { count: number; indexes: number[]; kind: "selected-bgm"; name: string }
  | { count: number; kind: "all-bgm"; name: string };

export type BgmSortDirection = "asc" | "desc";
export type BgmSortKey = "filename" | "index";

export interface BackgroundBgmItem {
  filename: string;
  originalIndex: number;
  path: string;
}

export interface BackgroundDeleteDialogCopy {
  body: string;
  confirmLabel: string;
  title: string;
}

interface BackgroundDeleteActions {
  deleteAllBgm: (name: string) => void;
  deleteAllImages: (name: string) => void;
  deleteBackground: (name: string) => void;
  deleteBgm: (target: { index: number; name: string }) => void;
  deleteImage: (target: { index: number; name: string }) => void;
  deleteSelectedBgm: (target: { indexes: number[]; name: string }) => void;
}

type BackgroundTranslate = (key: MessageKey, values?: Record<string, number | string>) => string;

export function createBackground(existingPrefixes: Iterable<string> = []): Background {
  return {
    bg_tags: "",
    bgm_list: [],
    bgm_tags: "",
    name: "",
    sprite_prefix: suggestUniqueSpritePrefix("", existingPrefixes, "bg"),
    sprites: [],
  };
}

export function upsertCatalogBackground(
  current: Background[],
  background: Background,
  originalName?: string,
): Background[] {
  const targetNames = new Set([originalName, background.name].filter(Boolean));
  const next: Background[] = [];
  let replaced = false;
  for (const item of current) {
    const matchedById = Boolean(background.id && item.id && item.id === background.id);
    if (matchedById || targetNames.has(item.name)) {
      if (!replaced) {
        next.push(background);
        replaced = true;
      }
      continue;
    }
    next.push(item);
  }
  if (!replaced) {
    next.push(background);
  }
  return next;
}

/** What a finished save returned, except for the fields that were edited after it was sent. */
export function mergeSavedBackground(current: Background, sent: Background, saved: Background): Background {
  const fields = Object.keys(sent) as (keyof Background)[];
  const edited = fields.filter((field) => field !== "id" && current[field] !== sent[field]);
  return { ...structuredClone(saved), ...Object.fromEntries(edited.map((field) => [field, current[field]])) };
}

export function backgroundKey(background: Pick<Background, "id" | "name">): string {
  return background.id || `name:${background.name}`;
}

/** What is typed in a group and saved without asking. */
export function backgroundText(background: Background): Pick<Background, "bg_tags" | "bgm_tags"> {
  return { bg_tags: background.bg_tags ?? "", bgm_tags: background.bgm_tags ?? "" };
}

export function serializeBackgroundNonIdentity(background: Pick<Background, "bg_tags" | "bgm_tags">): string {
  return JSON.stringify({
    bg_tags: background.bg_tags ?? "",
    bgm_tags: background.bgm_tags ?? "",
  });
}

export function backgroundDeleteDialogCopy(
  target: BackgroundDeleteTarget,
  t: BackgroundTranslate,
): BackgroundDeleteDialogCopy {
  switch (target.kind) {
    case "background":
      return {
        body: t("background.delete.confirmBody", { name: target.name }),
        confirmLabel: t("common.delete"),
        title: t("background.delete.confirmTitle"),
      };
    case "image":
      return {
        body: t("background.asset.deleteImageConfirmBody", {
          filename: target.filename,
          index: target.index + 1,
          name: target.name,
        }),
        confirmLabel: t("common.remove"),
        title: t("common.remove"),
      };
    case "all-images":
      return {
        body: t("background.asset.clearImagesConfirmBody", { count: target.count, name: target.name }),
        confirmLabel: t("common.delete"),
        title: t("background.asset.clearImages"),
      };
    case "bgm":
      return {
        body: t("background.asset.deleteBgmConfirmBody", {
          filename: target.filename,
          index: target.index + 1,
          name: target.name,
        }),
        confirmLabel: t("common.remove"),
        title: t("common.remove"),
      };
    case "selected-bgm":
      return {
        body: t("background.asset.deleteSelectedBgmConfirmBody", { count: target.count, name: target.name }),
        confirmLabel: t("common.delete"),
        title: t("background.asset.deleteSelectedBgm"),
      };
    case "all-bgm":
      return {
        body: t("background.asset.clearBgmConfirmBody", { count: target.count, name: target.name }),
        confirmLabel: t("common.delete"),
        title: t("background.asset.clearBgm"),
      };
  }
}

export function runBackgroundDeleteTarget(target: BackgroundDeleteTarget, actions: BackgroundDeleteActions) {
  switch (target.kind) {
    case "background":
      actions.deleteBackground(target.name);
      return;
    case "image":
      actions.deleteImage({ index: target.index, name: target.name });
      return;
    case "all-images":
      actions.deleteAllImages(target.name);
      return;
    case "bgm":
      actions.deleteBgm({ index: target.index, name: target.name });
      return;
    case "selected-bgm":
      actions.deleteSelectedBgm({ indexes: target.indexes, name: target.name });
      return;
    case "all-bgm":
      actions.deleteAllBgm(target.name);
      return;
  }
}
