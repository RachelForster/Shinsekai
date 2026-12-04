import type { VoiceReference } from "../../../entities/config/types";
import type { VoiceReferenceUpdateItem } from "../../../shared/platform/types";

export const VOICE_REF_EXTENSIONS = [".flac", ".m4a", ".mp3", ".ogg", ".opus", ".wav"];
export const VOICE_LANG_CODES = ["zh", "ja", "en", "ko", "yue"] as const;
const TRIGGER_TAG_RE = /^[a-z][a-z0-9_-]{0,47}$/;

export interface VoiceRefRowDraft {
  emotion: string;
  trigger_tag: string;
  text: string;
  lang: string;
}

export function cleanTriggerTagInput(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1).trim() : trimmed;
  return unwrapped.toLowerCase();
}

export function rowDraftFromSaved(ref: VoiceReference): VoiceRefRowDraft {
  return {
    emotion: ref.emotion ?? "",
    trigger_tag: ref.trigger_tag ?? "",
    text: ref.text ?? "",
    lang: ref.lang ?? "",
  };
}

export function draftsDiffer(draft: VoiceRefRowDraft, saved: VoiceReference): boolean {
  return (
    draft.emotion.trim() !== (saved.emotion ?? "").trim() ||
    cleanTriggerTagInput(draft.trigger_tag) !== (saved.trigger_tag ?? "").trim().toLowerCase() ||
    draft.text.trim() !== (saved.text ?? "").trim() ||
    draft.lang.trim().toLowerCase() !== (saved.lang ?? "").trim().toLowerCase()
  );
}

export function computeVoiceRefTagErrors(
  voiceReferences: readonly VoiceReference[],
  draftEdits: Record<string, VoiceRefRowDraft>,
  messages: {
    invalid: string;
    duplicate: (tag: string) => string;
  },
): Record<string, string> {
  const errors: Record<string, string> = {};
  const counts = new Map<string, number>();
  const normalizedById = new Map<string, string>();
  for (const ref of voiceReferences) {
    const draft = draftEdits[ref.id] ?? rowDraftFromSaved(ref);
    const norm = cleanTriggerTagInput(draft.trigger_tag);
    normalizedById.set(ref.id, norm);
    if (!norm) continue;
    if (!TRIGGER_TAG_RE.test(norm)) {
      errors[ref.id] = messages.invalid;
      continue;
    }
    counts.set(norm, (counts.get(norm) ?? 0) + 1);
  }
  for (const ref of voiceReferences) {
    if (errors[ref.id]) continue;
    const norm = normalizedById.get(ref.id) ?? "";
    if (norm && (counts.get(norm) ?? 0) > 1) {
      errors[ref.id] = messages.duplicate(norm);
    }
  }
  return errors;
}

export function collectDirtyVoiceRefItems(
  voiceReferences: readonly VoiceReference[],
  draftEdits: Record<string, VoiceRefRowDraft>,
): VoiceReferenceUpdateItem[] {
  const items: VoiceReferenceUpdateItem[] = [];
  for (const ref of voiceReferences) {
    const draft = draftEdits[ref.id];
    if (!draft || !draftsDiffer(draft, ref)) continue;
    items.push({
      id: ref.id,
      emotion: draft.emotion.trim(),
      trigger_tag: cleanTriggerTagInput(draft.trigger_tag),
      text: draft.text.trim(),
      lang: draft.lang.trim().toLowerCase(),
    });
  }
  return items;
}
