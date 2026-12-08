import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import { PlatformRequestError } from "../../errors";
import type { Background } from "../../slices/workspaceTypes";
import {
  baseName,
  normalizeSafePackageRelPath,
  readAssetBytes,
  textEncoder,
  triggerBlobDownload,
} from "./charPackageAssets";
import { stringifyCharacterYaml } from "./characterYamlSerializer";
import { zipEntries } from "./zipCodec";

function sanitizePackagePrefix(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[\\/:*?"<>|\s]+/g, "_");
  return cleaned || fallback;
}

function extractBgRelativePath(rawPath: string, category: "images" | "bgm"): string | null {
  const clean = String(rawPath ?? "").trim();
  if (!clean) return null;

  if (category === "images") {
    const imgMatch = /^vfs:\/\/backgrounds\/[^/]+\/images\/(.+)$/.exec(clean);
    if (imgMatch) {
      return normalizeSafePackageRelPath(imgMatch[1]);
    }
    const directMatch = /^vfs:\/\/backgrounds\/[^/]+\/(.+)$/.exec(clean);
    if (directMatch && !directMatch[1].startsWith("bgm/")) {
      return normalizeSafePackageRelPath(directMatch[1]);
    }
  } else {
    const bgmMatch = /^vfs:\/\/backgrounds\/[^/]+\/bgm\/(.+)$/.exec(clean);
    if (bgmMatch) {
      return normalizeSafePackageRelPath(bgmMatch[1]);
    }
    const directBgmMatch = /^vfs:\/\/bgm\/[^/]+\/(.+)$/.exec(clean);
    if (directBgmMatch) {
      return normalizeSafePackageRelPath(directBgmMatch[1]);
    }
  }

  return normalizeSafePackageRelPath(baseName(clean));
}

function allocateUniqueRelPath(candidateRel: string, usedRelLower: Set<string>): string {
  const safe = normalizeSafePackageRelPath(candidateRel) ?? "asset.bin";
  if (!usedRelLower.has(safe.toLowerCase())) {
    usedRelLower.add(safe.toLowerCase());
    return safe;
  }
  const slashIdx = safe.lastIndexOf("/");
  const dir = slashIdx >= 0 ? safe.slice(0, slashIdx) : "";
  const file = slashIdx >= 0 ? safe.slice(slashIdx + 1) : safe;
  const dotIdx = file.lastIndexOf(".");
  const stem = dotIdx > 0 ? file.slice(0, dotIdx) : file;
  const ext = dotIdx > 0 ? file.slice(dotIdx) : "";

  let counter = 1;
  let nextFile = `${stem}_${counter}${ext}`;
  let nextRel = dir ? `${dir}/${nextFile}` : nextFile;
  while (usedRelLower.has(nextRel.toLowerCase())) {
    counter += 1;
    nextFile = `${stem}_${counter}${ext}`;
    nextRel = dir ? `${dir}/${nextFile}` : nextFile;
  }
  usedRelLower.add(nextRel.toLowerCase());
  return nextRel;
}

export async function exportBgPackage(
  background: Background,
  options?: { triggerDownload?: boolean },
): Promise<{ filename: string; blob: Blob }> {
  const archiveEntries: Record<string, Uint8Array> = {};
  const prefix = sanitizePackagePrefix(background.sprite_prefix || background.name || "", "background");

  const exportedSprites: Array<Record<string, unknown>> = [];
  const usedSpriteRels = new Set<string>();
  const spriteRelBySource = new Map<string, string>();

  for (let i = 0; i < (background.sprites ?? []).length; i += 1) {
    const sprite = background.sprites[i];
    const rawPath = String(sprite?.path ?? "").trim();
    if (!rawPath) {
      throw new PlatformRequestError(
        translateRuntimeMessage("error.bg_export_asset_invalid", {
          index: i + 1,
          name: background.name,
          path: String(sprite?.path ?? ""),
        }),
        400,
        "bg_export_asset_invalid",
        { index: i + 1, name: background.name, path: String(sprite?.path ?? "") },
      );
    }

    const bytes = await readAssetBytes(rawPath);
    if (!bytes) {
      throw new PlatformRequestError(
        translateRuntimeMessage("error.bg_export_image_missing", {
          index: i + 1,
          name: background.name,
          path: rawPath,
        }),
        400,
        "bg_export_image_missing",
        { index: i + 1, name: background.name, path: rawPath },
      );
    }

    let pkgRel = spriteRelBySource.get(rawPath);
    if (!pkgRel) {
      const candidateRel = extractBgRelativePath(rawPath, "images") ?? `image_${i + 1}.png`;
      pkgRel = allocateUniqueRelPath(candidateRel, usedSpriteRels);
      spriteRelBySource.set(rawPath, pkgRel);
      archiveEntries[`sprites/${prefix}/${pkgRel}`] = bytes;
    }

    const spriteObj: Record<string, unknown> = { path: pkgRel };
    if (sprite.portrait_crop !== undefined) {
      spriteObj.portrait_crop = sprite.portrait_crop;
    }
    exportedSprites.push(spriteObj);
  }

  const exportedBgmList: string[] = [];
  const usedBgmRels = new Set<string>();
  const bgmRelBySource = new Map<string, string>();

  for (let i = 0; i < (background.bgm_list ?? []).length; i += 1) {
    const rawBgm = String(background.bgm_list[i] ?? "").trim();
    if (!rawBgm) {
      throw new PlatformRequestError(
        translateRuntimeMessage("error.bg_export_asset_invalid", {
          index: i + 1,
          name: background.name,
          path: String(background.bgm_list[i] ?? ""),
        }),
        400,
        "bg_export_asset_invalid",
        { index: i + 1, name: background.name, path: String(background.bgm_list[i] ?? "") },
      );
    }

    const bytes = await readAssetBytes(rawBgm);
    if (!bytes) {
      throw new PlatformRequestError(
        translateRuntimeMessage("error.bg_export_bgm_missing", {
          index: i + 1,
          name: background.name,
          path: rawBgm,
        }),
        400,
        "bg_export_bgm_missing",
        { index: i + 1, name: background.name, path: rawBgm },
      );
    }

    let pkgRel = bgmRelBySource.get(rawBgm);
    if (!pkgRel) {
      const candidateRel = extractBgRelativePath(rawBgm, "bgm") ?? `bgm_${i + 1}.mp3`;
      pkgRel = allocateUniqueRelPath(candidateRel, usedBgmRels);
      bgmRelBySource.set(rawBgm, pkgRel);
      archiveEntries[`bgm/${prefix}/${pkgRel}`] = bytes;
    }
    exportedBgmList.push(pkgRel);
  }

  const yamlObj: Record<string, unknown> = {
    name: background.name,
    sprite_prefix: prefix,
    sprites: exportedSprites,
    bg_tags: background.bg_tags ?? "",
    bgm_list: exportedBgmList,
    bgm_tags: background.bgm_tags ?? "",
  };

  archiveEntries["background.yaml"] = textEncoder.encode(stringifyCharacterYaml([yamlObj]));

  const zipBytes = await zipEntries(archiveEntries);
  const safeCopy = new Uint8Array(zipBytes.byteLength);
  safeCopy.set(zipBytes);
  const blob = new Blob([safeCopy], { type: "application/zip" });
  const safeFileBase = background.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "background";
  const filename = `${safeFileBase}.bg`;

  if (options?.triggerDownload !== false) {
    triggerBlobDownload(blob, filename);
  }

  return { filename, blob };
}
