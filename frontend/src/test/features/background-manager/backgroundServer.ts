import type { Mock } from "vitest";

import type { Background } from "../../../entities/config/types";
import { createBackground } from "../../../features/background-manager/backgroundUtils";
import { numberedTags, tagContents } from "../../../shared/assets/assetText";
import type { BackgroundTranslateInput } from "../../../shared/platform/types";
import { serve } from "./heldCalls";

const operations = [
  "autoLabelBackgroundImages",
  "deleteBackground",
  "deleteBackgroundBgm",
  "deleteBackgroundImage",
  "importBackgrounds",
  "listBackgrounds",
  "saveBackground",
  "saveBackgroundBgmTags",
  "saveBackgroundImageTags",
  "translateBackgroundFields",
  "uploadBackgroundBgm",
  "uploadBackgroundImages",
] as const;

export type BackgroundRepositoryMocks = Record<(typeof operations)[number], Mock>;

/** Stands in for the computer: it keeps the groups and changes them as the real one does. */
export function startBackgroundServer(repository: BackgroundRepositoryMocks, groups: Background[]) {
  let stored = structuredClone(groups);
  const find = (name: string) => {
    const group = stored.find((item) => item.name === name);
    if (!group) {
      throw new Error(`background not found: ${name}`);
    }
    return group;
  };
  const change = (name: string, changes: Partial<Background>) => Object.assign(find(name), changes);
  const withoutRow = (tags: string, count: number, index: number, prefix: string) =>
    numberedTags(
      prefix,
      tagContents(tags, count).filter((_, row) => row !== index),
    );

  const hold = {
    delete: serve(repository.deleteBackground, (name: string) => {
      find(name);
      stored = stored.filter((item) => item.name !== name);
    }),
    deleteImage: serve(repository.deleteBackgroundImage, (name: string, index: number) => {
      const { bg_tags, sprites } = find(name);
      return change(name, {
        bg_tags: withoutRow(bg_tags, sprites.length, index, "场景"),
        sprites: sprites.filter((_, row) => row !== index),
      });
    }),
    deleteTrack: serve(repository.deleteBackgroundBgm, (name: string, index: number) => {
      const { bgm_list, bgm_tags } = find(name);
      return change(name, {
        bgm_list: bgm_list.filter((_, row) => row !== index),
        bgm_tags: withoutRow(bgm_tags, bgm_list.length, index, "音乐"),
      });
    }),
    import: serve(repository.importBackgrounds, (paths: string[]) => {
      const imported = paths.map((path) => ({
        ...structuredClone(groups[0] ?? createBackground()),
        id: `id-${path}`,
        name: path,
        sprite_prefix: path.toLowerCase(),
      }));
      stored = [...stored, ...imported];
      return imported;
    }),
    label: serve(repository.autoLabelBackgroundImages, (name: string) => {
      const { bg_tags, sprites } = find(name);
      const rows = tagContents(bg_tags, sprites.length).map((tag, index) => tag || `label ${index + 1}`);
      const { bg_tags: tags } = change(name, { bg_tags: numberedTags("场景", rows) });
      return { annotatedCount: 1, failedCount: 0, skippedCount: 0, tags };
    }),
    list: serve(repository.listBackgrounds, () => stored),
    /** Never changes the files of a group. The id counts more than the name. */
    save: serve(repository.saveBackground, (group: Background, originalName?: string) => {
      const former =
        stored.find((item) => item.id && item.id === group.id) ??
        stored.find((item) => item.name === (originalName ?? group.name));
      if (former) {
        return Object.assign(former, { ...group, bgm_list: former.bgm_list, id: former.id, sprites: former.sprites });
      }
      const created = { ...group, id: `id-${group.name}` };
      stored.push(created);
      return created;
    }),
    saveImageTags: serve(repository.saveBackgroundImageTags, ({ bgTags, name }: { bgTags: string; name: string }) =>
      change(name, { bg_tags: bgTags }),
    ),
    saveTrackTags: serve(repository.saveBackgroundBgmTags, ({ bgmTags, name }: { bgmTags: string; name: string }) =>
      change(name, { bgm_tags: bgmTags }),
    ),
    translate: serve(repository.translateBackgroundFields, (input: BackgroundTranslateInput) => {
      const rows = input.bgmRowTags!.map((tag) => tag && `${tag} (fr)`);
      return {
        bgTags: input.bgTags.replace(/：(.+)/g, "：$1 (fr)"),
        bgmRowTags: rows,
        bgmTags: numberedTags("音乐", rows),
        name: input.name,
      };
    }),
    upload: serve(repository.uploadBackgroundImages, ({ name, paths }: { name: string; paths: string[] }) => {
      const { bg_tags, sprites } = find(name);
      return change(name, {
        bg_tags: numberedTags("场景", [...tagContents(bg_tags, sprites.length), ...paths.map(() => "")]),
        sprites: [...sprites, ...paths.map((path) => ({ path }))],
      });
    }),
    uploadTracks: serve(
      repository.uploadBackgroundBgm,
      ({ bgmTags, name, paths }: { bgmTags: string; name: string; paths: string[] }) => {
        const { bgm_list, bgm_tags } = find(name);
        const rows = tagContents(bgmTags || bgm_tags, bgm_list.length);
        return change(name, {
          bgm_list: [...bgm_list, ...paths],
          bgm_tags: numberedTags("音乐", [...rows, ...paths.map(() => "")]),
        });
      },
    ),
  };

  return { change, find, hold, names: () => stored.map((item) => item.name) };
}
