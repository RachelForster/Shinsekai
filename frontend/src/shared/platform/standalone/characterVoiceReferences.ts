import { PlatformRequestError } from "../errors";
import type { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import type { Character } from "../slices/characterTypes";
import type { CharacterVoiceReferencesPlatform } from "../slices/characterVoiceTypes";
import { deleteVfsPath, isVfsPath, normalizeVfsPath } from "./storage/vfsBlobRegistry";

export interface StandaloneCharacterVoiceReferenceDeps {
  ensureInitialized: () => Promise<void>;
  getCharacters: () => Character[];
  persistAppConfig: () => Promise<void>;
  baseCharacters: CharacterVoiceReferencesPlatform;
  relocatePathsList: (rawPaths: string[], targetDirVfsPrefix: string, existingPaths?: string[]) => Promise<string[]>;
  sanitizeVfsFileName: (raw: string) => string;
  tr: (key: Parameters<typeof translateRuntimeMessage>[0], values?: Record<string, string | number>) => string;
}

function normalizeOptionalVfsPath(rawPath: string | undefined): string {
  if (!rawPath || !isVfsPath(rawPath)) return "";
  try {
    return normalizeVfsPath(rawPath);
  } catch {
    return "";
  }
}

function collectReferencedVfsPaths(characters: readonly Character[]): Set<string> {
  const referenced = new Set<string>();
  for (const char of characters) {
    const referAudio = normalizeOptionalVfsPath(char.refer_audio_path);
    if (referAudio) referenced.add(referAudio);
    for (const vr of char.voice_references ?? []) {
      const normalized = normalizeOptionalVfsPath(vr.path);
      if (normalized) referenced.add(normalized);
    }
    for (const sprite of char.sprites ?? []) {
      const spVoice = normalizeOptionalVfsPath(sprite.voice_path);
      if (spVoice) referenced.add(spVoice);
    }
  }
  return referenced;
}

export function createStandaloneCharacterVoiceReferences(
  deps: StandaloneCharacterVoiceReferenceDeps,
): CharacterVoiceReferencesPlatform {
  const {
    baseCharacters,
    ensureInitialized,
    getCharacters,
    persistAppConfig,
    relocatePathsList,
    sanitizeVfsFileName,
    tr,
  } = deps;

  return {
    async uploadVoiceReferences(input) {
      await ensureInitialized();
      const targetChar = getCharacters().find((c) => c.name === input.name);
      if (!targetChar) {
        throw new Error(tr("plat.preview.char.notFound", { name: input.name }));
      }
      const prefix = sanitizeVfsFileName(targetChar.sprite_prefix || targetChar.name || "character");
      const existingPaths = (targetChar.voice_references ?? []).map((vr) => vr.path).filter(Boolean);
      const relocatedPaths = await relocatePathsList(
        input.paths,
        `vfs://characters/${prefix}/speech/voice_refs`,
        existingPaths,
      );
      const res = await baseCharacters.uploadVoiceReferences({ ...input, paths: relocatedPaths });
      await persistAppConfig();
      return res;
    },

    async updateVoiceReferences(input) {
      await ensureInitialized();
      const res = await baseCharacters.updateVoiceReferences(input);
      await persistAppConfig();
      return res;
    },

    async deleteVoiceReferences(input) {
      await ensureInitialized();
      const targetChar = getCharacters().find((c) => c.name === input.name);
      const prefix = targetChar ? sanitizeVfsFileName(targetChar.sprite_prefix || targetChar.name || "character") : "";
      const managedPrefix = prefix ? normalizeVfsPath(`vfs://characters/${prefix}/speech/voice_refs`) : "";
      const deleteSet = new Set(input.ids);
      const removedCandidates = (targetChar?.voice_references ?? [])
        .filter((vr) => deleteSet.has(vr.id))
        .map((vr) => normalizeOptionalVfsPath(vr.path))
        .filter(Boolean);

      const res = await baseCharacters.deleteVoiceReferences(input);
      await persistAppConfig();

      if (removedCandidates.length && managedPrefix) {
        const stillReferenced = collectReferencedVfsPaths(getCharacters());
        for (const vfsPath of new Set(removedCandidates)) {
          if (stillReferenced.has(vfsPath)) continue;
          if (
            vfsPath.startsWith(`${managedPrefix}/`) ||
            (vfsPath.startsWith("vfs://characters/") && vfsPath.includes("/speech/voice_refs/"))
          ) {
            await deleteVfsPath(vfsPath);
          }
        }
      }
      return res;
    },

    async annotateVoiceReferences(input, options) {
      await ensureInitialized();
      const res = await baseCharacters.annotateVoiceReferences(input, options);
      await persistAppConfig();
      return res;
    },

    async smartPickVoiceReferences() {
      await ensureInitialized();
      throw new PlatformRequestError(tr("plat.standalone.voiceSmartPickUnsupported"), 400);
    },

    cancelVoiceReferenceTask(taskId) {
      return baseCharacters.cancelVoiceReferenceTask
        ? baseCharacters.cancelVoiceReferenceTask(taskId)
        : Promise.resolve({ cancelRequested: true, id: taskId });
    },
  };
}
