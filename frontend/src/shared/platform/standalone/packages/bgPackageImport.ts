import type { Sprite } from "../../slices/characterTypes";
import type { Background } from "../../slices/workspaceTypes";
import { guessMimeTypeFromPath, putVfsBlob } from "../storage/vfsBlobRegistry";
import {
  baseName,
  findEntryByBasenameUnderPrefix,
  findEntryBytes,
  joinPosix,
  resolveNameConflict,
  resolvePrefixConflict,
  textDecoder,
  toBytes,
} from "./charPackageAssets";
import { parseYaml } from "./characterYamlCodec";
import { unzipEntries } from "./zipCodec";

export async function importBgPackage(
  source: File | Blob | ArrayBuffer | Uint8Array,
  existingBackgrounds: Background[],
): Promise<Background[]> {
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
  const imported: Background[] = [];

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
        const spriteName = baseName(origPath);
        const found =
          findEntryBytes(entries, [
            joinPosix("sprites", originalPrefix, spriteName),
            joinPosix("sprites", originalPrefix, origPath),
            origPath,
          ]) ?? findEntryByBasenameUnderPrefix(entries, "sprites", spriteName);

        if (found) {
          vfsSpritePath = `vfs://backgrounds/${newPrefix}/${spriteName}`;
          await putVfsBlob(vfsSpritePath, found.bytes, {
            mimeType: guessMimeTypeFromPath(spriteName),
            persist: true,
          });
        }
      }

      if (vfsSpritePath) {
        nextSprites.push({ path: vfsSpritePath });
      }
    }

    const bgmRaw = Array.isArray(raw.bgm_list) ? raw.bgm_list : [];
    const nextBgmList: string[] = [];
    for (const bItem of bgmRaw) {
      const origBgm = String(bItem ?? "").trim();
      if (!origBgm) continue;
      const bgmName = baseName(origBgm);
      const found =
        findEntryBytes(entries, [joinPosix("bgm", originalPrefix, bgmName), origBgm]) ??
        findEntryByBasenameUnderPrefix(entries, "bgm", bgmName);

      if (found) {
        const vfsBgmPath = `vfs://bgm/${newPrefix}/${bgmName}`;
        await putVfsBlob(vfsBgmPath, found.bytes, {
          mimeType: guessMimeTypeFromPath(bgmName, "audio/mpeg"),
          persist: true,
        });
        nextBgmList.push(vfsBgmPath);
      }
    }

    imported.push({
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : undefined,
      name: newName,
      sprite_prefix: newPrefix,
      sprites: nextSprites,
      bg_tags: String(raw.bg_tags ?? ""),
      bgm_list: nextBgmList,
      bgm_tags: String(raw.bgm_tags ?? ""),
    });
  }

  return imported;
}
