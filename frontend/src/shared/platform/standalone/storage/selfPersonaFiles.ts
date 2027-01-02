import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import { findSelfPersona, SELF_PERSONA_SPRITE_PREFIX } from "../../../playerCharacterOptions";
import type { Character } from "../../slices/characterTypes";
import type { IdbBatchOp } from "./indexedDbStore";
import { sanitizeVfsFileName } from "./vfsAssetPaths";
import { deleteVfsPath, isVfsPath, listVfsPaths, normalizeVfsPath, renameVfsEntries } from "./vfsBlobRegistry";

const CHARACTER_FILES = "vfs://characters/";

function folderOf(character: Pick<Character, "name" | "sprite_prefix">): string {
  const name = character.sprite_prefix.trim() || character.name || "character";
  return normalizeVfsPath(`${CHARACTER_FILES}${sanitizeVfsFileName(name)}`);
}

/** Copies `value` with every stored file path replaced, also where a path is an object key. */
function mapPaths<T>(value: T, replace: (path: string) => string): T {
  if (typeof value === "string") {
    return (isVfsPath(value) ? replace(normalizeVfsPath(value)) : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapPaths(item, replace)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [mapPaths(key, replace), mapPaths(item, replace)]),
    ) as T;
  }
  return value;
}

function referencedFiles(characters: readonly Character[]): Set<string> {
  const paths = new Set<string>();
  mapPaths(characters, (path) => {
    paths.add(path);
    return path;
  });
  return paths;
}

export interface SelfPersonaMove {
  /** Moves the files and stores the configuration with the new paths, both or neither. */
  apply: (characters: Character[], configRecord: () => IdbBatchOp) => Promise<Character>;
}

/** What has to move when the built-in persona gets another folder; undefined when nothing has to. */
export function planSelfPersonaMove(
  characters: readonly Character[],
  persona: Character,
  nextPrefix: string,
): SelfPersonaMove | undefined {
  const source = folderOf(persona);
  const target = folderOf({ name: persona.name, sprite_prefix: nextPrefix.trim() || SELF_PERSONA_SPRITE_PREFIX });
  if (source === target) {
    return undefined;
  }
  const others = characters.filter((item) => item !== persona);
  const theirs = referencedFiles(others);
  const moves = new Map(
    others.some((item) => folderOf(item) === source)
      ? []
      : listVfsPaths(source)
          .filter((path) => !theirs.has(path))
          .map((path) => [path, `${target}${path.slice(source.length)}`]),
  );
  if (others.some((item) => folderOf(item) === target) || [...moves.values()].some((path) => theirs.has(path))) {
    throw new Error(translateRuntimeMessage("identity.error.duplicatePrefix", { prefix: nextPrefix }));
  }
  if (!moves.size) {
    return undefined;
  }
  return {
    async apply(current, configRecord) {
      const index = current.findIndex((item) => item === findSelfPersona(current));
      const saved = current[index];
      current[index] = mapPaths(saved, (path) => moves.get(path) ?? path);
      if (!(await renameVfsEntries(moves, configRecord()))) {
        current[index] = { ...saved, sprite_prefix: persona.sprite_prefix };
        throw new Error(translateRuntimeMessage("plat.standalone.folderMoveFailed"));
      }
      return structuredClone(current[index]);
    },
  };
}

/** Deletes what `former` kept on this device, not what others use; returns whether something is left. */
export async function removeSelfPersonaFiles(characters: readonly Character[], former: Character): Promise<boolean> {
  const folder = folderOf(former);
  const others = characters.filter((item) => item !== findSelfPersona(characters));
  const theirs = referencedFiles(others);
  const own = new Set(others.some((item) => folderOf(item) === folder) ? [] : listVfsPaths(folder));
  for (const path of referencedFiles([former])) {
    if (path.startsWith(CHARACTER_FILES)) {
      own.add(path);
    }
  }
  for (const path of own) {
    if (!theirs.has(path)) {
      await deleteVfsPath(path);
    }
  }
  return listVfsPaths(folder).some((path) => !theirs.has(path));
}
