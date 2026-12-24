import type { AdapterExtraFieldSchema } from "../../entities/config/types";
import type { Character } from "../../shared/platform/types";
import { getCharacterDisplayName, isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";

export const TTS_CHARACTER_VOICE_MAP_KEYS = new Set(["character_voices", "character_reference_ids"]);

export interface CharacterVoiceEntry {
  character: string;
  voiceId: string;
}

export interface CharacterVoiceRow {
  character: string;
  customCharacter: boolean;
  id: string;
  voiceId: string;
}

export interface CharacterVoiceOption {
  label: string;
  value: string;
}

export type CharacterVoiceValidationError = "duplicate" | "incomplete" | null;

export interface CharacterVoiceValidationResult {
  entries: CharacterVoiceEntry[];
  error: CharacterVoiceValidationError;
  invalidRowIds: Set<string>;
}

/** Return whether an adapter extra schema key stores a per-character TTS voice mapping. */
export function isTtsCharacterVoiceMapKey(key: string): boolean {
  return TTS_CHARACTER_VOICE_MAP_KEYS.has(key);
}

/** Separate per-character voice map fields from regular adapter extra fields while preserving order. */
export function splitCharacterVoiceMapSchema(schema: Record<string, AdapterExtraFieldSchema>): {
  regularSchema: Record<string, AdapterExtraFieldSchema>;
  voiceMapFields: Array<{ key: string; schema: AdapterExtraFieldSchema }>;
} {
  const regularSchema: Record<string, AdapterExtraFieldSchema> = {};
  const voiceMapFields: Array<{ key: string; schema: AdapterExtraFieldSchema }> = [];
  for (const [key, field] of Object.entries(schema)) {
    if (isTtsCharacterVoiceMapKey(key)) {
      voiceMapFields.push({ key, schema: field });
    } else {
      regularSchema[key] = field;
    }
  }
  return { regularSchema, voiceMapFields };
}

function collectObjectMappings(raw: Record<string, unknown>, target: Map<string, string>): void {
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const character = rawKey.trim();
    const voiceId =
      typeof rawValue === "string"
        ? rawValue.trim()
        : typeof rawValue === "number" && Number.isFinite(rawValue)
          ? String(rawValue).trim()
          : "";
    if (character && voiceId) {
      target.set(character, voiceId);
    }
  }
}

/** Parse persisted character->voice mappings from JSON strings, objects, or Name=VoiceID lines. */
export function parseCharacterVoiceEntries(raw: unknown): CharacterVoiceEntry[] {
  if (!raw) {
    return [];
  }
  const dedup = new Map<string, string>();
  if (typeof raw === "object" && !Array.isArray(raw)) {
    collectObjectMappings(raw as Record<string, unknown>, dedup);
    return Array.from(dedup.entries(), ([character, voiceId]) => ({ character, voiceId }));
  }
  if (typeof raw !== "string") {
    return [];
  }
  const text = raw.trim();
  if (!text) {
    return [];
  }
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        collectObjectMappings(parsed as Record<string, unknown>, dedup);
        return Array.from(dedup.entries(), ([character, voiceId]) => ({ character, voiceId }));
      }
      return [];
    } catch {
      return [];
    }
  }
  for (const line of text.replace(/;/g, "\n").replace(/,/g, "\n").split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry) {
      continue;
    }
    // Check "=" before ":" because cloud voice IDs often contain colons (e.g. FunAudioLLM/CosyVoice2-0.5B:claire).
    const eqIdx = entry.indexOf("=");
    const colonIdx = entry.indexOf(":");
    const sepIdx = eqIdx >= 0 ? eqIdx : colonIdx;
    if (sepIdx <= 0) {
      continue;
    }
    const character = entry.slice(0, sepIdx).trim();
    const voiceId = entry.slice(sepIdx + 1).trim();
    if (character && voiceId) {
      dedup.set(character, voiceId);
    }
  }
  return Array.from(dedup.entries(), ([character, voiceId]) => ({ character, voiceId }));
}

function canSerializeAsLines(character: string, voiceId: string): boolean {
  return !/[=:,;\r\n{}]/.test(character) && !/[,;\r\n]/.test(voiceId);
}

/** Serialize character->voice entries to compact Name=VoiceID lines, or JSON when values need escaping. */
export function serializeCharacterVoiceEntries(entries: readonly CharacterVoiceEntry[]): string {
  const dedup = new Map<string, string>();
  for (const entry of entries) {
    const character = entry.character.trim();
    const voiceId = entry.voiceId.trim();
    if (character && voiceId) {
      dedup.set(character, voiceId);
    }
  }
  if (dedup.size === 0) {
    return "";
  }
  const pairs = Array.from(dedup.entries());
  if (pairs.every(([character, voiceId]) => canSerializeAsLines(character, voiceId))) {
    return pairs.map(([character, voiceId]) => `${character}=${voiceId}`).join("\n");
  }
  return JSON.stringify(Object.fromEntries(pairs));
}

/** Build deduplicated character dropdown options, placing AI characters before the user persona. */
export function buildCharacterVoiceOptions(characters: readonly Character[]): CharacterVoiceOption[] {
  const aiOptions: CharacterVoiceOption[] = [];
  const selfOptions: CharacterVoiceOption[] = [];
  const seen = new Set<string>();

  for (const character of characters) {
    const value = String(character.name ?? "").trim();
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    const label = getCharacterDisplayName(character).trim() || value;
    const option = { label, value };
    if (isSelfPersonaCharacter(character)) {
      selfOptions.push(option);
    } else {
      aiOptions.push(option);
    }
  }
  return [...aiOptions, ...selfOptions];
}

/** Validate table rows, ignoring completely blank rows and flagging incomplete or duplicate entries. */
export function validateCharacterVoiceRows(rows: readonly CharacterVoiceRow[]): CharacterVoiceValidationResult {
  const nonBlank: Array<{ character: string; id: string; voiceId: string }> = [];
  const incompleteIds = new Set<string>();

  for (const row of rows) {
    const character = row.character.trim();
    const voiceId = row.voiceId.trim();
    if (!character && !voiceId) {
      continue;
    }
    if (!character || !voiceId) {
      incompleteIds.add(row.id);
      continue;
    }
    nonBlank.push({ character, id: row.id, voiceId });
  }

  if (incompleteIds.size > 0) {
    return { entries: [], error: "incomplete", invalidRowIds: incompleteIds };
  }

  const seenByLowerName = new Map<string, string[]>();
  for (const row of nonBlank) {
    const key = row.character.toLowerCase();
    const bucket = seenByLowerName.get(key) ?? [];
    bucket.push(row.id);
    seenByLowerName.set(key, bucket);
  }

  const duplicateIds = new Set<string>();
  for (const ids of seenByLowerName.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        duplicateIds.add(id);
      }
    }
  }

  if (duplicateIds.size > 0) {
    return { entries: [], error: "duplicate", invalidRowIds: duplicateIds };
  }

  return {
    entries: nonBlank.map(({ character, voiceId }) => ({ character, voiceId })),
    error: null,
    invalidRowIds: new Set<string>(),
  };
}
