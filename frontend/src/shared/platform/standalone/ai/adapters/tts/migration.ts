import type { ApiConfig } from "../../../../slices/configTypes";

const ALIAS_MAP: Record<string, string> = {
  openai: "openai-tts",
  siliconflow: "siliconflow-tts",
  minimax: "minimax-tts",
  qwen: "qwen-tts",
  elevenlabs: "elevenlabs-tts",
  "fish-audio": "fish-audio-cloud",
  "fish-audio-s2-pro": "fish-audio-cloud",
};

function migrateExtraFields(raw: Record<string, unknown>): Record<string, unknown> {
  const next = { ...raw };
  if (typeof next.base_api_url === "string" && next.base_api_url.trim() && !next.base_url) {
    next.base_url = next.base_api_url.trim();
  }
  if (typeof next.default_voice_id === "string" && next.default_voice_id.trim() && !next.voice) {
    next.voice = next.default_voice_id.trim();
  }
  return next;
}

export function resolveStandaloneTtsProviderSlug(
  provider: string,
  extraConfigs?: Record<string, Record<string, unknown>>,
): string {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  if (!clean || clean === "none") return clean || "none";
  if (clean === "openai-speech") {
    const legacy = extraConfigs?.["openai-speech"] ?? {};
    const url = String(legacy.base_url ?? legacy.base_api_url ?? "")
      .trim()
      .toLowerCase();
    return !url || url.includes("siliconflow") ? "siliconflow-tts" : "openai-tts";
  }
  return ALIAS_MAP[clean] ?? clean;
}

export function migrateStandaloneTtsConfig(apiConfig: ApiConfig): ApiConfig {
  const rawExtras = apiConfig.tts_extra_configs ?? {};
  const extras: Record<string, Record<string, unknown>> = { ...rawExtras };
  const targetSlug = resolveStandaloneTtsProviderSlug(apiConfig.tts_provider, rawExtras);

  if (rawExtras["openai-speech"]) {
    const openSpeechSlug = resolveStandaloneTtsProviderSlug("openai-speech", rawExtras);
    if (!extras[openSpeechSlug]) {
      extras[openSpeechSlug] = migrateExtraFields(rawExtras["openai-speech"]);
    }
  }
  if (rawExtras["fish-audio-s2-pro"] && !extras["fish-audio-cloud"]) {
    extras["fish-audio-cloud"] = migrateExtraFields(rawExtras["fish-audio-s2-pro"]);
  }
  if (extras[targetSlug]) {
    extras[targetSlug] = migrateExtraFields(extras[targetSlug]);
  }

  if (targetSlug === apiConfig.tts_provider && extras === rawExtras) {
    return apiConfig;
  }
  return {
    ...apiConfig,
    tts_provider: targetSlug,
    tts_extra_configs: extras,
  };
}
