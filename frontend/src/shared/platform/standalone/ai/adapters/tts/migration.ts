import { isMobileAllowedTtsSlug, TTS_PROVIDER_ALIASES } from "../../../../../config/providerSpecs";
import type { ApiConfig } from "../../../../slices/configTypes";
import type { RuntimeTarget } from "../../../../runtimeTarget";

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

function isSiliconFlowUrl(rawUrl: string): boolean {
  const clean = String(rawUrl || "").trim();
  if (!clean) return true;
  try {
    const host = new URL(clean).hostname.toLowerCase();
    return (
      host === "siliconflow.cn" ||
      host.endsWith(".siliconflow.cn") ||
      host === "siliconflow.com" ||
      host.endsWith(".siliconflow.com")
    );
  } catch {
    return false;
  }
}

function mergeMigratedLegacyBucket(
  legacy: Record<string, unknown>,
  existing: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const migrated = migrateExtraFields(legacy);
  if (!existing) {
    return migrated;
  }
  if (String(existing.api_key ?? "").trim()) {
    return existing;
  }
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, val] of Object.entries(migrated)) {
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      merged[key] = val;
    }
  }
  return merged;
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
    const url = String(legacy.base_url ?? legacy.base_api_url ?? "").trim();
    return isSiliconFlowUrl(url) ? "siliconflow-tts" : "openai-tts";
  }
  return TTS_PROVIDER_ALIASES[clean] ?? clean;
}

export function migrateStandaloneTtsConfig(apiConfig: ApiConfig, target?: RuntimeTarget): ApiConfig {
  const rawExtras = apiConfig.tts_extra_configs ?? {};
  const extras: Record<string, Record<string, unknown>> = { ...rawExtras };
  const targetSlug = resolveStandaloneTtsProviderSlug(apiConfig.tts_provider, rawExtras);
  const effectiveTargetSlug = target === "mobile" && !isMobileAllowedTtsSlug(targetSlug) ? "none" : targetSlug;

  if (rawExtras["openai-speech"]) {
    const openSpeechSlug = resolveStandaloneTtsProviderSlug("openai-speech", rawExtras);
    extras[openSpeechSlug] = mergeMigratedLegacyBucket(rawExtras["openai-speech"], extras[openSpeechSlug]);
  }
  if (rawExtras["fish-audio-s2-pro"]) {
    extras["fish-audio-cloud"] = mergeMigratedLegacyBucket(rawExtras["fish-audio-s2-pro"], extras["fish-audio-cloud"]);
  }
  if (effectiveTargetSlug !== "none" && extras[effectiveTargetSlug]) {
    extras[effectiveTargetSlug] = migrateExtraFields(extras[effectiveTargetSlug]);
  }

  return {
    ...apiConfig,
    tts_provider: effectiveTargetSlug,
    tts_extra_configs: extras,
  };
}
