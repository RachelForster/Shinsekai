import { bytesToBase64 } from "../../httpClient";
import type { StandaloneTtsInput } from "../types";

export function strField(extra: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = extra[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return "";
}

export function parseCharacterVoices(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const name = k.trim();
      const voice = typeof v === "string" ? v.trim() : "";
      if (name && voice) out[name] = voice;
    }
    return out;
  }
  if (typeof raw !== "string") return {};
  const text = raw.trim();
  if (!text) return {};
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as unknown;
      return typeof parsed === "object" && parsed && !Array.isArray(parsed) ? parseCharacterVoices(parsed) : {};
    } catch {
      return {};
    }
  }
  const out: Record<string, string> = {};
  for (const line of text.replace(/;/g, "\n").replace(/,/g, "\n").split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry) continue;
    const eqIdx = entry.indexOf("=");
    const colonIdx = entry.indexOf(":");
    const sepIdx = eqIdx >= 0 ? eqIdx : colonIdx;
    if (sepIdx <= 0) continue;
    const name = entry.slice(0, sepIdx).trim();
    const voice = entry.slice(sepIdx + 1).trim();
    if (name && voice) out[name] = voice;
  }
  return out;
}

export function resolveCharacterVoice(
  input: StandaloneTtsInput,
  extra: Record<string, unknown>,
  defaultVoice: string,
  ...voiceFieldKeys: string[]
): string {
  const map = parseCharacterVoices(extra.character_voices ?? extra.character_reference_ids);
  const charName = input.characterName.trim();
  if (charName) {
    if (map[charName]) return map[charName];
    const lower = charName.toLowerCase();
    for (const [mappedName, mappedVoice] of Object.entries(map)) {
      if (mappedName.toLowerCase() === lower) return mappedVoice;
    }
  }
  const configured = strField(extra, ...(voiceFieldKeys.length ? voiceFieldKeys : ["voice", "default_voice_id"]));
  return configured || defaultVoice;
}

export function resolveCloudTtsApiKey(
  input: StandaloneTtsInput,
  extra: Record<string, unknown>,
  aliases: readonly string[],
  allowActiveLlmFallback = false,
): string {
  const explicitKey = strField(extra, "api_key");
  if (explicitKey) return explicitKey;
  if (extra.reuse_llm_key === false) return "";

  const keys = input.apiConfig.llm_api_key ?? {};
  for (const alias of aliases) {
    const candidate = typeof keys[alias] === "string" ? keys[alias].trim() : "";
    if (candidate) return candidate;
  }
  const lowered = new Set(aliases.map((item) => item.toLowerCase()));
  for (const [key, value] of Object.entries(keys)) {
    if (lowered.has(key.trim().toLowerCase())) {
      const candidate = typeof value === "string" ? value.trim() : "";
      if (candidate) return candidate;
    }
  }
  if (allowActiveLlmFallback) {
    const active =
      typeof keys[input.apiConfig.llm_provider] === "string" ? keys[input.apiConfig.llm_provider].trim() : "";
    if (active) return active;
  }
  return "";
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== "undefined") {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read Blob"));
      reader.readAsArrayBuffer(blob);
    });
  }
  if (typeof Response !== "undefined") {
    return new Uint8Array(await new Response(blob).arrayBuffer());
  }
  throw new Error("Failed to read audio reference Blob");
}

export async function blobToDataUri(blob: Blob): Promise<string> {
  const bytes = await readBlobBytes(blob);
  const mime = blob.type || "audio/wav";
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function toSafeBlob(bytes: Uint8Array, mimeType: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mimeType });
}
