import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformRequestError } from "../../../../shared/platform/errors";
import type { Background, BackgroundsPlatform } from "../../../../shared/platform/slices/workspaceTypes";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { createStandaloneBackgroundsPlatform } from "../../../../shared/platform/standalone/standaloneBackgrounds";
import { exportBgPackage } from "../../../../shared/platform/standalone/packages/bgPackageExport";
import { importBgPackage } from "../../../../shared/platform/standalone/packages/bgPackageImport";
import { readBlobBytes, toBytes } from "../../../../shared/platform/standalone/packages/charPackageAssets";
import { unzipEntries, zipEntries } from "../../../../shared/platform/standalone/packages/zipCodec";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  getVfsBlob,
  getVfsBlobAsync,
  hydrateVfsBlobs,
  listVfsPaths,
  putVfsBlob,
  resetVfsRegistryForTests,
} from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

const DAY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 1, 1]);
const NIGHT_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2, 2, 2]);
const BGM_BYTES = new Uint8Array([0x49, 0x44, 0x33, 3, 3, 3]);

describe("standalone .bg package export/import codec", () => {
  beforeEach(async () => {
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("round-trips multi-image, subdirectory sprites, BGM, tags, portrait_crop, and conflict re-import", async () => {
    await putVfsBlob("vfs://backgrounds/campus/images/day/quad.png", DAY_PNG, {
      mimeType: "image/png",
      persist: true,
    });
    await putVfsBlob("vfs://backgrounds/campus/images/night/quad.png", NIGHT_PNG, {
      mimeType: "image/png",
      persist: true,
    });
    await putVfsBlob("vfs://backgrounds/campus/bgm/theme.mp3", BGM_BYTES, {
      mimeType: "audio/mpeg",
      persist: true,
    });

    const { filename, blob } = await exportBgPackage(
      {
        name: "Campus",
        sprite_prefix: "campus",
        sprites: [
          {
            path: "vfs://backgrounds/campus/images/day/quad.png",
            portrait_crop: { x: 0.4, y: 0.5, zoom: 1.5 },
          },
          {
            path: "vfs://backgrounds/campus/images/night/quad.png",
          },
        ],
        bg_tags: "场景 1：白天广场\n场景 2：夜晚广场\n",
        bgm_list: ["vfs://backgrounds/campus/bgm/theme.mp3"],
        bgm_tags: "音乐 1：校园主题\n",
      },
      { triggerDownload: false },
    );

    expect(filename).toBe("Campus.bg");
    const entries = await unzipEntries(await toBytes(blob));
    expect(entries.has("background.yaml")).toBe(true);
    expect(entries.has("sprites/campus/day/quad.png")).toBe(true);
    expect(entries.has("sprites/campus/night/quad.png")).toBe(true);
    expect(entries.has("bgm/campus/theme.mp3")).toBe(true);

    const firstList = await importBgPackage(blob, []);
    expect(firstList).toHaveLength(1);
    const first = firstList[0];
    expect(first.name).toBe("Campus");
    expect(first.sprite_prefix).toBe("campus");
    expect(first.sprites.map((s) => s.path)).toEqual([
      "vfs://backgrounds/campus/day/quad.png",
      "vfs://backgrounds/campus/night/quad.png",
    ]);
    expect(first.sprites[0].portrait_crop).toEqual({ x: 0.4, y: 0.5, zoom: 1.5 });
    expect(await readBlobBytes(getVfsBlob(first.sprites[0].path)!)).toEqual(DAY_PNG);
    expect(await readBlobBytes(getVfsBlob(first.sprites[1].path)!)).toEqual(NIGHT_PNG);
    expect(first.bgm_list).toEqual(["vfs://bgm/campus/theme.mp3"]);
    expect(await readBlobBytes(getVfsBlob(first.bgm_list[0])!)).toEqual(BGM_BYTES);
    expect(first.bg_tags).toBe("场景 1：白天广场\n场景 2：夜晚广场\n");
    expect(first.bgm_tags).toBe("音乐 1：校园主题\n");

    const secondList = await importBgPackage(blob, firstList);
    expect(secondList[0].name).not.toBe(first.name);
    expect(secondList[0].sprite_prefix).not.toBe(first.sprite_prefix);
    expect(secondList[0].id).not.toBe(first.id);
    expect(await readBlobBytes(getVfsBlob(secondList[0].sprites[0].path)!)).toEqual(DAY_PNG);
    expect(await readBlobBytes(getVfsBlob(secondList[0].sprites[1].path)!)).toEqual(NIGHT_PNG);
  });

  it("throws structured PlatformRequestError when a referenced image is missing", async () => {
    let caught: unknown;
    try {
      await exportBgPackage(
        {
          name: "Broken",
          sprite_prefix: "broken",
          sprites: [{ path: "vfs://backgrounds/broken/images/missing.png" }],
          bg_tags: "",
          bgm_list: [],
          bgm_tags: "",
        },
        { triggerDownload: false },
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PlatformRequestError);
    expect((caught as PlatformRequestError).errorCode).toBe("bg_export_image_missing");
    expect((caught as PlatformRequestError).errorParams).toEqual({
      index: 1,
      name: "Broken",
      path: "vfs://backgrounds/broken/images/missing.png",
    });
  });

  it("exports and imports real .bg archives through createStandalonePlatform().backgrounds", async () => {
    const p1 = createStandalonePlatform({ target: "web" });
    await p1.backgrounds.save({
      name: "Harbor",
      sprite_prefix: "harbor",
      sprites: [],
      bg_tags: "",
      bgm_list: [],
      bgm_tags: "",
    });
    if (!p1.files.stageUploads) {
      throw new Error("expected standalone files.stageUploads to be defined");
    }
    const uploaded = await p1.files.stageUploads([new File([DAY_PNG], "pier.png", { type: "image/png" })]);
    await p1.backgrounds.uploadImages({
      bgTags: "",
      name: "Harbor",
      paths: uploaded,
    });
    await p1.backgrounds.saveImageTags({ bgTags: "场景 1：海港栈桥\n", name: "Harbor" });

    const exportPath = await p1.backgrounds.export("Harbor");
    expect(exportPath).toBe("vfs://exports/Harbor.bg");
    const exportedBlob = await getVfsBlobAsync(exportPath);
    expect(exportedBlob).toBeDefined();

    const imported = await p1.backgrounds.import([exportedBlob! as File]);
    expect(imported).toHaveLength(1);
    expect(imported[0].sprites).toHaveLength(1);
    expect(await readBlobBytes(getVfsBlob(imported[0].sprites[0].path)!)).toEqual(DAY_PNG);
  });

  it("does not leave orphaned VFS or IndexedDB media when a multi-file standalone import fails on a later archive", async () => {
    await putVfsBlob("vfs://backgrounds/campus/images/quad.png", DAY_PNG, {
      mimeType: "image/png",
      persist: true,
    });
    await putVfsBlob("vfs://backgrounds/campus/bgm/theme.mp3", BGM_BYTES, {
      mimeType: "audio/mpeg",
      persist: true,
    });
    const { blob: validBlob } = await exportBgPackage(
      {
        name: "Campus",
        sprite_prefix: "campus",
        sprites: [{ path: "vfs://backgrounds/campus/images/quad.png" }],
        bg_tags: "",
        bgm_list: ["vfs://backgrounds/campus/bgm/theme.mp3"],
        bgm_tags: "",
      },
      { triggerDownload: false },
    );

    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();

    const corruptBytes = await zipEntries({ "not-a-manifest.txt": new TextEncoder().encode("oops") });
    const corruptBlob = new Blob([new Uint8Array(corruptBytes)], { type: "application/zip" });

    const platform = createStandalonePlatform({ target: "web" });
    await expect(platform.backgrounds.import([validBlob as File, corruptBlob as File])).rejects.toThrow(
      "missing background.yaml",
    );

    const listed = await platform.backgrounds.list();
    expect(listed.some((bg) => bg.name === "Campus")).toBe(false);
    expect(listVfsPaths("vfs://backgrounds/campus")).toEqual([]);
    expect(listVfsPaths("vfs://bgm/campus")).toEqual([]);

    resetVfsRegistryForTests();
    await hydrateVfsBlobs();
    expect(listVfsPaths("vfs://backgrounds/campus")).toEqual([]);
    expect(listVfsPaths("vfs://bgm/campus")).toEqual([]);
  });

  it("rolls back newly written VFS and IndexedDB blobs if persistAppConfig fails during standalone import", async () => {
    await putVfsBlob("vfs://backgrounds/campus/images/quad.png", DAY_PNG, {
      mimeType: "image/png",
      persist: true,
    });
    await putVfsBlob("vfs://backgrounds/campus/bgm/theme.mp3", BGM_BYTES, {
      mimeType: "audio/mpeg",
      persist: true,
    });
    const { blob: validBlob } = await exportBgPackage(
      {
        name: "Campus",
        sprite_prefix: "campus",
        sprites: [{ path: "vfs://backgrounds/campus/images/quad.png" }],
        bg_tags: "",
        bgm_list: ["vfs://backgrounds/campus/bgm/theme.mp3"],
        bgm_tags: "",
      },
      { triggerDownload: false },
    );

    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();

    const backgrounds: Background[] = [];
    const baseStub = {} as BackgroundsPlatform;
    const platform = createStandaloneBackgroundsPlatform({
      baseBackgrounds: baseStub,
      clone: <T>(value: T): T => structuredClone(value),
      ensureInitialized: async () => undefined,
      getBackgrounds: () => backgrounds,
      persistAppConfig: async () => {
        throw new Error("quota exceeded");
      },
      relocatePathsList: async (paths) => paths,
      sanitizeVfsFileName: (raw) => raw,
      tr: (key) => key,
    });

    await expect(platform.import([validBlob as File])).rejects.toThrow("quota exceeded");
    expect(backgrounds).toEqual([]);
    expect(listVfsPaths("vfs://backgrounds")).toEqual([]);
    expect(listVfsPaths("vfs://bgm")).toEqual([]);

    resetVfsRegistryForTests();
    await hydrateVfsBlobs();
    expect(listVfsPaths("vfs://backgrounds")).toEqual([]);
    expect(listVfsPaths("vfs://bgm")).toEqual([]);
  });
});
