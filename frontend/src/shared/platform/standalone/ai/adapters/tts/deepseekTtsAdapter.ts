import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import { deepseekTtsSchema } from "../../../../deepseekTtsSchema";
import type { StandaloneTtsAdapter } from "../types";
import { resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const spec = getTtsProviderSpec("deepseek-tts")!;

function billableCharacters(text: string): number {
  let count = 0;
  for (const char of text) {
    count += /[\p{Unified_Ideograph}\uF900-\uFAFF\u{2F800}-\u{2FA1F}]/u.test(char) ? 2 : 1;
  }
  return count;
}

export const deepseekTtsAdapter: StandaloneTtsAdapter = {
  id: spec.id,
  get label() {
    return translateRuntimeMessage(spec.labelKey);
  },
  browserCors: "proxy-only",
  get description() {
    return translateRuntimeMessage("api.tts.deepseek.notice");
  },
  schema: deepseekTtsSchema,
  async synthesize(input, extra, http) {
    const text = input.text.trim();
    const key = resolveCloudTtsApiKey(input, extra, spec.llmKeyAliases);
    if (!text || !key || billableCharacters(text) > 10_000) return null;
    const voice = resolveCharacterVoice(input, extra, String(deepseekTtsSchema.voice.default));
    if (!deepseekTtsSchema.voice.choices?.includes(voice)) return null;

    const base = (strField(extra, "base_url", "base_api_url") || spec.defaultCloudBaseUrl)
      .replace(/\/+$/, "")
      .replace(/\/tools\/tts$/i, "");
    const body = JSON.stringify({
      text,
      voice_id: voice,
      format: "wav",
      filter_markdown: extra.filter_markdown !== false,
    });
    if (new TextEncoder().encode(body).length > 64 * 1024) return null;
    const response = await http({
      url: `${base}/tools/tts`,
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      timeoutMs: 60_000,
      signal: input.signal,
    });
    const audio = response.body;
    if (!response.ok || audio.length < 64 || audio.length > 32 * 1024 * 1024) return null;
    if (
      String.fromCharCode(...audio.subarray(0, 4)) !== "RIFF" ||
      String.fromCharCode(...audio.subarray(8, 12)) !== "WAVE"
    )
      return null;
    return toSafeBlob(audio, "audio/wav");
  },
};
