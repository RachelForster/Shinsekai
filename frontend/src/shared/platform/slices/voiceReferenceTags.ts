export const STRICT_VOICE_TRIGGER_TAG_RE = /^[a-z][a-z0-9_-]{0,47}$/;
export const RESERVED_VOICE_TRIGGER_TAGS = new Set(["default", "reset", "none"]);

export function unwrapVoiceTriggerTag(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1).trim() : trimmed;
  return unwrapped.toLowerCase();
}

export function isReservedVoiceTriggerTag(tag: string): boolean {
  return RESERVED_VOICE_TRIGGER_TAGS.has(unwrapVoiceTriggerTag(tag));
}

export function normalizeVoiceTriggerTagCoerced(raw: string): string {
  const slug = unwrapVoiceTriggerTag(raw)
    .replace(/[\s./:,;]+/g, "_")
    .replace(/[^a-z0-9_-]+/g, "")
    .replace(/_+/g, "_")
    .replace(/^[-_]+|[-_]+$/g, "");
  if (!slug) return "";
  const prefixed = /^[a-z]/.test(slug) && !RESERVED_VOICE_TRIGGER_TAGS.has(slug) ? slug : `tone_${slug}`;
  return prefixed.slice(0, 48).replace(/[-_]+$/g, "");
}

export function dedupeVoiceTriggerTag(raw: string, used: Set<string>): string {
  const base = normalizeVoiceTriggerTagCoerced(raw) || "tone";
  let candidate = base;
  let counter = 2;
  while (used.has(candidate) || RESERVED_VOICE_TRIGGER_TAGS.has(candidate)) {
    candidate = `${base.slice(0, 42).replace(/[-_]+$/g, "") || "tone"}_${counter}`;
    counter += 1;
  }
  return candidate;
}

export function normalizeImportedVoiceTag(raw: string, used: Set<string>): string {
  const trimmed = unwrapVoiceTriggerTag(raw);
  if (!trimmed) return "";
  const coerced = normalizeVoiceTriggerTagCoerced(trimmed);
  if (!coerced) return "";
  if (STRICT_VOICE_TRIGGER_TAG_RE.test(trimmed) && !RESERVED_VOICE_TRIGGER_TAGS.has(trimmed) && !used.has(trimmed)) {
    return trimmed;
  }
  return dedupeVoiceTriggerTag(coerced, used);
}
