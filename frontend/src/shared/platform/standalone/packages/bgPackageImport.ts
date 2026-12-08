import type { Sprite } from "../../slices/characterTypes";
import type { Background } from "../../slices/workspaceTypes";
import { deleteVfsPath, guessMimeTypeFromPath, putVfsBlob } from "../storage/vfsBlobRegistry";
import {
  baseName,
  extractArchiveRelativePath,
  findEntryByBasenameUnderPrefix,
  findEntryBytes,
  joinPosix,
  normalizeSafePackageRelPath,
  resolveNameConflict,
  resolvePrefixConflict,
  textDecoder,
  toBytes,
} from "./charPackageAssets";
import { parseYaml } from "./characterYamlCodec";
import { unzipEntries } from "./zipCodec";

function allocateBgId(rawId: unknown, usedIds: Set<string>): string | undefined {
  const cleaned = typeof rawId === "string" ? rawId.trim() : "";
  if (cleaned && !usedIds.has(cleaned)) {
    usedIds.add(cleaned);
    return cleaned;
  }
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    const generated = crypto.randomUUID().replace(/-/g, "");
    usedIds.add(generated);
    return generated;
  }
  return undefined;
}

function resolveBgArchiveEntry(
  entries: Map<string, Uint8Array>,
  category: "sprites" | "bgm",
  originalPrefix: string,
  rawPath: string,
): { path: string; bytes: Uint8Array; relPath: string } | undefined {
  const safeRel = normalizeSafePackageRelPath(rawPath);
  const fallbackBase = baseName(rawPath);
  const candidates: string[] = [];
  if (safeRel) {
    candidates.push(joinPosix(category, originalPrefix, safeRel));
  }
  if (fallbackBase) {
    candidates.push(joinPosix(category, originalPrefix, fallbackBase));
  }
  if (safeRel) {
    candidates.push(safeRel);
  }

  const found =
    findEntryBytes(entries, candidates) ??
    (fallbackBase ? findEntryByBasenameUnderPrefix(entries, category, fallbackBase) : undefined);
  if (!found) {
    return undefined;
  }

  const relPath =
    extractArchiveRelativePath(found.path, joinPosix(category, originalPrefix)) ??
    extractArchiveRelativePath(found.path, category) ??
    normalizeSafePackageRelPath(found.path) ??
    safeRel ??
    normalizeSafePackageRelPath(fallbackBase);

  if (!relPath) {
    return undefined;
  }
  return { ...found, relPath };
}

export interface StagedBgMediaAsset {
  path: string;
  bytes: Uint8Array;
  mimeType: string;
}

export interface StagedBgPackageImport {
  backgrounds: Background[];
  assets: StagedBgMediaAsset[];
}

export async function rollbackStagedBgAssets(paths: readonly string[]): Promise<void> {
  await Promise.allSettled(paths.map((path) => deleteVfsPath(path)));
}

export async function commitStagedBgAssets(assets: readonly StagedBgMediaAsset[]): Promise<string[]> {
  const writtenPaths: string[] = [];
  const seenPaths = new Set<string>();
  try {
    for (const asset of assets) {
      if (!seenPaths.has(asset.path)) {
        seenPaths.add(asset.path);
        writtenPaths.push(asset.path);
      }
      await putVfsBlob(asset.path, asset.bytes, {
        mimeType: asset.mimeType,
        persist: true,
      });
    }
    return writtenPaths;
  } catch (err) {
    await rollbackStagedBgAssets(writtenPaths);
    throw err;
  }
}

export async function stageBgPackageImport(
  source: File | Blob | ArrayBuffer | Uint8Array,
  existingBackgrounds: Background[],
): Promise<StagedBgPackageImport> {
  const bytes = await toBytes(source);
  const entries = await unzipEntries(bytes);

  const yamlEntry = findEntryBytes(entries, ["background.yaml", "backgrounds.yaml", "background.yml"]);
  if (!yamlEntry) {
    throw new Error("Background archive is missing background.yaml");
  }

  const parsed = parseYaml(textDecoder.decode(yamlEntry.bytes));
  const rawList = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? [parsed] : [];

  if (!rawList.length || !rawList.every((item) => item && typeof item === "object")) {
    throw new Error("Invalid background.yaml format");
  }

  const existingNames = new Set<string>(existingBackgrounds.map((b) => b.name));
  const existingPrefixes = new Set<string>(existingBackgrounds.map((b) => b.sprite_prefix));
  const usedIds = new Set<string>(existingBackgrounds.map((b) => b.id).filter((id): id is string => Boolean(id)));
  const imported: Background[] = [];
  const assetsByPath = new Map<string, StagedBgMediaAsset>();

  for (const rawItem of rawList) {
    const raw = rawItem as Record<string, unknown>;
    const originalName = String(raw.name ?? "Imported Scene").trim() || "Imported Scene";
    const originalPrefix = String(raw.sprite_prefix ?? originalName).trim() || "background";

    const newName = resolveNameConflict(originalName, existingNames);
    const newPrefix = resolvePrefixConflict(originalPrefix, existingPrefixes);
    existingNames.add(newName);
    existingPrefixes.add(newPrefix);

    const spritesRaw = Array.isArray(raw.sprites) ? raw.sprites : [];
    const nextSprites: Sprite[] = [];
    for (const sItem of spritesRaw) {
      if (!sItem || typeof sItem !== "object") continue;
      const sObj = sItem as Record<string, unknown>;
      const origPath = String(sObj.path ?? "").trim();
      let vfsSpritePath = "";

      if (origPath) {
        const found = resolveBgArchiveEntry(entries, "sprites", originalPrefix, origPath);
        if (found) {
          vfsSpritePath = `vfs://backgrounds/${newPrefix}/${found.relPath}`;
          assetsByPath.set(vfsSpritePath, {
            path: vfsSpritePath,
            bytes: found.bytes,
            mimeType: guessMimeTypeFromPath(found.relPath),
          });
        }
      }

      if (vfsSpritePath) {
        nextSprites.push({
          path: vfsSpritePath,
          ...(sObj.portrait_crop && typeof sObj.portrait_crop === "object"
            ? { portrait_crop: sObj.portrait_crop as Sprite["portrait_crop"] }
            : {}),
        });
      }
    }

    const bgmRaw = Array.isArray(raw.bgm_list) ? raw.bgm_list : [];
    const nextBgmList: string[] = [];
    for (const bItem of bgmRaw) {
      const origBgm = String(bItem ?? "").trim();
      if (!origBgm) continue;
      const found = resolveBgArchiveEntry(entries, "bgm", originalPrefix, origBgm);
      if (found) {
        const vfsBgmPath = `vfs://bgm/${newPrefix}/${found.relPath}`;
        assetsByPath.set(vfsBgmPath, {
          path: vfsBgmPath,
          bytes: found.bytes,
          mimeType: guessMimeTypeFromPath(found.relPath, "audio/mpeg"),
        });
        nextBgmList.push(vfsBgmPath);
      }
    }

    const id = allocateBgId(raw.id, usedIds);
    imported.push({
      ...(id ? { id } : {}),
      name: newName,
      sprite_prefix: newPrefix,
      sprites: nextSprites,
      bg_tags: String(raw.bg_tags ?? ""),
      bgm_list: nextBgmList,
      bgm_tags: String(raw.bgm_tags ?? ""),
    });
  }

  return {
    backgrounds: imported,
    assets: [...assetsByPath.values()],
  };
}

export async function importBgPackage(
  source: File | Blob | ArrayBuffer | Uint8Array,
  existingBackgrounds: Background[],
): Promise<Background[]> {
  const staged = await stageBgPackageImport(source, existingBackgrounds);
  await commitStagedBgAssets(staged.assets);
  return staged.backgrounds;
}
