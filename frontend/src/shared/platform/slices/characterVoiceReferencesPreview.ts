import { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import type { Character } from "./characterTypes";
import type {
  CharacterVoiceReferencesPlatform,
  VoiceReference,
  VoiceReferenceAnnotateResult,
  VoiceReferenceSmartPickResult,
} from "./characterVoiceTypes";
import { type BrowserPreviewContext, delay, previewTask } from "./previewContext";

const STRICT_TRIGGER_TAG_RE = /^[a-z][a-z0-9_-]{0,47}$/;

function unwrapTriggerTag(raw: string): string {
  const trimmed = raw.trim();
  return (trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1).trim() : trimmed).toLowerCase();
}

function normalizeTriggerTag(raw: string): string {
  const slug = unwrapTriggerTag(raw)
    .replace(/[\s./:,;]+/g, "_")
    .replace(/[^a-z0-9_-]+/g, "")
    .replace(/_+/g, "_")
    .replace(/^[-_]+|[-_]+$/g, "");
  if (!slug) return "";
  const prefixed = /^[a-z]/.test(slug) ? slug : `tone_${slug}`;
  return prefixed.slice(0, 48).replace(/[-_]+$/g, "");
}

function dedupeTriggerTag(raw: string, used: Set<string>): string {
  const base = normalizeTriggerTag(raw) || "tone";
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 42).replace(/[-_]+$/g, "") || "tone"}_${counter}`;
    counter += 1;
  }
  return candidate;
}

function fileBasename(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, "/").split(/[?#]/)[0];
  return clean.split("/").filter(Boolean).pop() ?? "voice.wav";
}

function createRefId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `vref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createCharacterVoiceReferencesPreviewPlatform(
  ctx: BrowserPreviewContext,
): CharacterVoiceReferencesPlatform {
  const { config } = ctx;
  const tr = (key: Parameters<typeof translateRuntimeMessage>[0], values?: Record<string, string | number>) =>
    translateRuntimeMessage(key, values, config.system_config.ui_language);

  const findCharacter = (name: string): Character => {
    const character = config.characters.find((item) => item.name === name);
    if (!character) {
      throw new Error(tr("plat.preview.char.notFound", { name }));
    }
    return character;
  };

  return {
    async uploadVoiceReferences(input) {
      const character = findCharacter(input.name);
      const prefix = character.sprite_prefix || "character";
      const existing = [...(character.voice_references ?? [])];
      const existingPaths = new Set(existing.map((item) => item.path));
      const added: VoiceReference[] = [];
      for (const rawPath of input.paths) {
        const trimmed = String(rawPath ?? "").trim();
        if (!trimmed) continue;
        const targetPath = trimmed.startsWith("vfs://")
          ? trimmed
          : `data/speech/${prefix}/voice_refs/${fileBasename(trimmed)}`;
        if (existingPaths.has(targetPath)) continue;
        existingPaths.add(targetPath);
        added.push({
          id: createRefId(),
          path: targetPath,
          emotion: "",
          trigger_tag: "",
          text: "",
          lang: "",
          duration_seconds: 5.0,
          detected_emotion: "",
        });
      }
      character.voice_references = [...existing, ...added];
      return delay(character);
    },

    async updateVoiceReferences(input) {
      const character = findCharacter(input.name);
      const current = [...(character.voice_references ?? [])];
      const patchById = new Map(input.items.map((item) => [item.id, item]));
      const next = current.map((ref) => {
        const patch = patchById.get(ref.id);
        if (!patch) return ref;
        let nextTag = ref.trigger_tag;
        if (patch.trigger_tag !== undefined) {
          const candidate = unwrapTriggerTag(patch.trigger_tag);
          if (candidate && !STRICT_TRIGGER_TAG_RE.test(candidate)) {
            throw new Error(`Invalid English trigger tag: ${patch.trigger_tag}`);
          }
          nextTag = candidate;
        }
        return {
          ...ref,
          emotion: patch.emotion !== undefined ? patch.emotion.trim() : ref.emotion,
          trigger_tag: nextTag,
          text: patch.text !== undefined ? patch.text.trim() : ref.text,
          lang: patch.lang !== undefined ? patch.lang.trim().toLowerCase() : ref.lang,
        };
      });
      const seenTags = new Set<string>();
      for (const ref of next) {
        const tag = ref.trigger_tag.trim().toLowerCase();
        if (!tag) continue;
        if (seenTags.has(tag)) {
          throw new Error(`Duplicate trigger_tag: ${tag}`);
        }
        seenTags.add(tag);
      }
      character.voice_references = next;
      return delay(character);
    },

    async deleteVoiceReferences(input) {
      const character = findCharacter(input.name);
      const deleteSet = new Set(input.ids);
      character.voice_references = (character.voice_references ?? []).filter((ref) => !deleteSet.has(ref.id));
      return delay(character);
    },

    async annotateVoiceReferences(input, options) {
      const character = findCharacter(input.name);
      const taskId = `preview-voice-annotate-${Date.now()}`;
      const targetIdSet = input.ids?.length ? new Set(input.ids) : null;
      const refs = [...(character.voice_references ?? [])];
      const targetIds = new Set(
        refs
          .filter((ref) => {
            if (targetIdSet && !targetIdSet.has(ref.id)) return false;
            if (input.overwrite) return true;
            return !ref.emotion || !ref.trigger_tag || !ref.text || !ref.lang;
          })
          .map((ref) => ref.id),
      );
      const takenTags = new Set(
        refs
          .filter((ref) => !targetIds.has(ref.id) && ref.trigger_tag.trim())
          .map((ref) => ref.trigger_tag.trim().toLowerCase()),
      );
      let annotatedCount = 0;
      const next = refs.map((ref) => {
        if (!targetIds.has(ref.id)) return ref;
        const emotion = ref.emotion.trim() || "neutral";
        const triggerTag = dedupeTriggerTag(ref.trigger_tag || emotion, takenTags);
        takenTags.add(triggerTag);
        annotatedCount += 1;
        return {
          ...ref,
          emotion,
          trigger_tag: triggerTag,
          lang: ref.lang.trim() || "zh",
          detected_emotion: ref.detected_emotion || "neutral",
          duration_seconds: ref.duration_seconds ?? 5.0,
        };
      });
      character.voice_references = next;
      const result: VoiceReferenceAnnotateResult = {
        character: structuredClone(character),
        annotatedCount,
        failedCount: 0,
        failures: [],
        skippedCount: refs.length - targetIds.size,
      };
      previewTask(
        taskId,
        {
          completedItems: 1,
          message: "",
          phase: "completed",
          progress: 1,
          result,
          status: "succeeded",
          title: "Voice Annotation",
          totalItems: 1,
        },
        options,
      );
      return delay(result);
    },

    async smartPickVoiceReferences(input, options) {
      const character = findCharacter(input.name);
      const taskId = `preview-voice-pick-${Date.now()}`;
      const prefix = character.sprite_prefix || "character";
      const existing = [...(character.voice_references ?? [])];
      const takenTags = new Set(existing.map((ref) => ref.trigger_tag.trim().toLowerCase()).filter(Boolean));
      const presets = [
        { emotion: "happy", tag: "happy", file: "sample_happy.wav" },
        { emotion: "calm", tag: "calm", file: "sample_calm.wav" },
      ].slice(0, Math.max(1, Math.min(input.maxCount ?? 2, 2)));
      const added: VoiceReference[] = presets.map((preset) => {
        const triggerTag = dedupeTriggerTag(preset.tag, takenTags);
        takenTags.add(triggerTag);
        return {
          id: createRefId(),
          path: `data/speech/${prefix}/voice_refs/${preset.file}`,
          emotion: preset.emotion,
          trigger_tag: triggerTag,
          text: "",
          lang: "zh",
          duration_seconds: 5.2,
          detected_emotion: preset.emotion,
        };
      });
      character.voice_references = [...existing, ...added];
      const result: VoiceReferenceSmartPickResult = {
        character: structuredClone(character),
        pickedCount: added.length,
        scannedCount: added.length,
        eligibleCount: added.length,
        emotionBuckets: presets.map((item) => item.emotion),
      };
      previewTask(
        taskId,
        {
          completedItems: 1,
          message: "",
          phase: "completed",
          progress: 1,
          result,
          status: "succeeded",
          title: "Smart Voice Pick",
          totalItems: 1,
        },
        options,
      );
      return delay(result);
    },

    cancelVoiceReferenceTask: async (taskId) => delay({ cancelRequested: true, id: taskId }),
  };
}
