import type { QueryClient } from "@tanstack/react-query";

import { backgroundsQueryKey } from "../../entities/background/repository";
import type { Background } from "../../entities/config/types";
import { numberedTags, tagContents } from "../../shared/assets/assetText";
import { suggestUniqueSpritePrefix } from "../../shared/assets/spritePrefix";
import { TAG_PREFIX_MUSIC, TAG_PREFIX_SCENE } from "../../shared/constants";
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

/** Asks again for a list that is still on its way: it may be from before a save that has just been answered. */
export function restartRunningList(queryClient: QueryClient) {
  if (queryClient.isFetching({ queryKey: backgroundsQueryKey })) {
    void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
  }
}

/** What a finished save returned, except for the fields that were edited after it was sent. */
export function mergeSavedBackground(current: Background, sent: Background, saved: Background): Background {
  const draft = { ...current, name: current.name.trim(), sprite_prefix: current.sprite_prefix.trim() };
  const fields = Object.keys(sent) as (keyof Background)[];
  const edited = fields.filter((field) => field !== "id" && draft[field] !== sent[field]);
  return { ...structuredClone(saved), ...Object.fromEntries(edited.map((field) => [field, current[field]])) };
}

/** A tag block, with a row of text for each file. */
export interface TagBlock {
  files: string[];
  tags: string;
}

export function imageTagBlock({ bg_tags, sprites }: Background): TagBlock {
  return { files: sprites.map(({ path }) => path), tags: bg_tags };
}

export function bgmTagBlock({ bgm_list, bgm_tags }: Background): TagBlock {
  return { files: bgm_list, tags: bgm_tags };
}

/** The text of each file. A file can be in the list more than once. */
function rowsByFile({ files, tags }: TagBlock): Map<string, string> {
  const texts = tagContents(tags, files.length);
  const rows = new Map<string, string>();
  files.forEach((file, index) => {
    let key = file;
    while (rows.has(key)) {
      key += "\n";
    }
    rows.set(key, texts[index]);
  });
  return rows;
}

/**
 * The tag block for `files` as a job returned it, except for the rows that were edited in the draft: those that are
 * not as in each block of `former`. Files are compared by path, because a job can add and remove rows.
 */
export function mergeTagRows(
  prefix: string,
  files: string[],
  returned: TagBlock,
  draft: TagBlock,
  former: TagBlock[],
): string {
  const returnedRows = rowsByFile(returned);
  const draftRows = rowsByFile(draft);
  const formerRows = former.map(rowsByFile);
  const rows = [...rowsByFile({ files, tags: "" }).keys()].map((file) => {
    const typed = draftRows.get(file) ?? "";
    const isEdited = draftRows.has(file) && formerRows.some((texts) => (texts.get(file) ?? "") !== typed);
    return isEdited ? typed : (returnedRows.get(file) ?? typed);
  });
  const returnedTexts = [...returnedRows.values()];
  const isAsReturned = rows.length === returnedTexts.length && rows.every((tag, row) => tag === returnedTexts[row]);
  return isAsReturned ? returned.tags : numberedTags(prefix, rows);
}

/** The draft after a job has changed the pictures. `former` is what the draft and the list had when it was sent. */
export function mergeImages(current: Background, saved: Background, former: Background[]): Background {
  const returned = imageTagBlock(saved);
  return {
    ...current,
    bg_tags: mergeTagRows(
      TAG_PREFIX_SCENE,
      returned.files,
      returned,
      imageTagBlock(current),
      former.map(imageTagBlock),
    ),
    sprites: saved.sprites,
  };
}

/** The draft after a job has changed the music, like `mergeImages`. */
export function mergeBgm(current: Background, saved: Background, former: Background[]): Background {
  const returned = bgmTagBlock(saved);
  return {
    ...current,
    bgm_list: saved.bgm_list,
    bgm_tags: mergeTagRows(TAG_PREFIX_MUSIC, returned.files, returned, bgmTagBlock(current), former.map(bgmTagBlock)),
  };
}

/** The draft with the files that a rename returned. If some have come or gone meanwhile, rows stay with their files. */
export function adoptFiles(current: Background, saved: Background): Background {
  const blank = { ...saved, bg_tags: "", bgm_tags: "" };
  const images = current.sprites.length === saved.sprites.length ? current : mergeImages(current, blank, [blank]);
  const bgm = current.bgm_list.length === saved.bgm_list.length ? current : mergeBgm(current, blank, [blank]);
  return {
    ...current,
    bg_tags: images.bg_tags,
    bgm_list: saved.bgm_list,
    bgm_tags: bgm.bgm_tags,
    sprites: saved.sprites,
  };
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
