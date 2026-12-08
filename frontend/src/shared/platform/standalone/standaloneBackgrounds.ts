import type { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import type { Background, BackgroundsPlatform } from "../slices/workspaceTypes";
import { exportBgPackage } from "./packages/bgPackageExport";
import {
  commitStagedBgAssets,
  rollbackStagedBgAssets,
  stageBgPackageImport,
  type StagedBgMediaAsset,
} from "./packages/bgPackageImport";
import { getVfsBlobAsync, isVfsPath, putVfsBlob } from "./storage/vfsBlobRegistry";

export interface StandaloneBackgroundsDeps {
  baseBackgrounds: BackgroundsPlatform;
  clone: <T>(value: T) => T;
  ensureInitialized: () => Promise<void>;
  getBackgrounds: () => Background[];
  persistAppConfig: () => Promise<void>;
  relocatePathsList: (rawPaths: string[], targetDirVfsPrefix: string, existingPaths?: string[]) => Promise<string[]>;
  sanitizeVfsFileName: (raw: string) => string;
  tr: (key: Parameters<typeof translateRuntimeMessage>[0], values?: Record<string, string | number>) => string;
}

export function createStandaloneBackgroundsPlatform(deps: StandaloneBackgroundsDeps): BackgroundsPlatform {
  const {
    baseBackgrounds,
    clone,
    ensureInitialized,
    getBackgrounds,
    persistAppConfig,
    relocatePathsList,
    sanitizeVfsFileName,
    tr,
  } = deps;

  return {
    ...baseBackgrounds,
    async list() {
      await ensureInitialized();
      return clone(getBackgrounds());
    },
    async save(bg, origName) {
      await ensureInitialized();
      const res = await baseBackgrounds.save(bg, origName);
      await persistAppConfig();
      return res;
    },
    async delete(name) {
      await ensureInitialized();
      await baseBackgrounds.delete(name);
      await persistAppConfig();
    },
    async import(items) {
      await ensureInitialized();
      const importedAll: Background[] = [];
      const stagedAssets: StagedBgMediaAsset[] = [];
      for (const item of items) {
        let blobSource: Blob;
        if (item instanceof Blob) {
          blobSource = item;
        } else if (typeof item === "string" && isVfsPath(item)) {
          const blob = await getVfsBlobAsync(item);
          if (!blob) throw new Error(tr("plat.standalone.bgPackageFileMissing", { path: item }));
          blobSource = blob;
        } else {
          throw new Error(tr("plat.standalone.bgImportSelectorOnly"));
        }
        const staged = await stageBgPackageImport(blobSource, [...getBackgrounds(), ...importedAll]);
        importedAll.push(...staged.backgrounds);
        stagedAssets.push(...staged.assets);
      }
      const writtenPaths = await commitStagedBgAssets(stagedAssets);
      const backgrounds = getBackgrounds();
      const previousLength = backgrounds.length;
      backgrounds.push(...importedAll);
      try {
        await persistAppConfig();
      } catch (err) {
        backgrounds.length = previousLength;
        await rollbackStagedBgAssets(writtenPaths);
        throw err;
      }
      return clone(importedAll);
    },
    async export(name) {
      await ensureInitialized();
      const targetBg = getBackgrounds().find((b) => b.name === name);
      if (!targetBg) throw new Error(tr("plat.preview.bg.notFound"));
      const { filename, blob } = await exportBgPackage(targetBg, { triggerDownload: true });
      const exportVfsPath = `vfs://exports/${filename}`;
      await putVfsBlob(exportVfsPath, blob, { mimeType: "application/zip", persist: false });
      return exportVfsPath;
    },
    async autoLabelImages(name, options) {
      await ensureInitialized();
      const res = await baseBackgrounds.autoLabelImages(name, options);
      await persistAppConfig();
      return res;
    },
    async uploadImages(input) {
      await ensureInitialized();
      const bg = getBackgrounds().find((b) => b.name === input.name);
      const prefix = sanitizeVfsFileName(bg?.sprite_prefix || input.name || "background");
      const existing = (bg?.sprites ?? []).map((s) => s.path);
      const relocated = await relocatePathsList(input.paths, `vfs://backgrounds/${prefix}/images`, existing);
      const res = await baseBackgrounds.uploadImages({ ...input, paths: relocated });
      await persistAppConfig();
      return res;
    },
    async uploadBgm(input) {
      await ensureInitialized();
      const bg = getBackgrounds().find((b) => b.name === input.name);
      const prefix = sanitizeVfsFileName(bg?.sprite_prefix || input.name || "background");
      const existing = bg?.bgm_list ?? [];
      const relocated = await relocatePathsList(input.paths, `vfs://backgrounds/${prefix}/bgm`, existing);
      const res = await baseBackgrounds.uploadBgm({ ...input, paths: relocated });
      await persistAppConfig();
      return res;
    },
    async deleteImage(name, idx) {
      await ensureInitialized();
      const res = await baseBackgrounds.deleteImage(name, idx);
      await persistAppConfig();
      return res;
    },
    async deleteAllImages(name) {
      await ensureInitialized();
      const res = await baseBackgrounds.deleteAllImages(name);
      await persistAppConfig();
      return res;
    },
    async deleteBgm(name, idx) {
      await ensureInitialized();
      const res = await baseBackgrounds.deleteBgm(name, idx);
      await persistAppConfig();
      return res;
    },
    async deleteAllBgm(name) {
      await ensureInitialized();
      const res = await baseBackgrounds.deleteAllBgm(name);
      await persistAppConfig();
      return res;
    },
    async saveImageTags(input) {
      await ensureInitialized();
      const res = await baseBackgrounds.saveImageTags(input);
      await persistAppConfig();
      return res;
    },
    async saveBgmTags(input) {
      await ensureInitialized();
      const res = await baseBackgrounds.saveBgmTags(input);
      await persistAppConfig();
      return res;
    },
  };
}
