import {
  CLOUD_TTS_LLM_PROVIDER_MAP,
  isCloudTtsProviderSlug,
  isManagedCloudTtsProviderSlug,
  isMobileAllowedTtsProviderSlug,
  isServerConfigTtsProviderSlug,
  ttsProviderOptions,
  withCurrentOption,
} from "../../entities/config/providerOptions";
import type { AdapterCatalog, AdapterExtraFieldSchema, ApiConfig } from "../../entities/config/types";
import { getTtsProviderSpec } from "../../shared/config/providerSpecs";
import { resolveFormOptionLabel } from "../../shared/form-schema";
import { formatTtsProviderLabel, translateRuntimeMessage, type TranslateFn } from "../../shared/i18n";
import { normalizeTtsProvider, switchTtsProvider } from "./ttsProviderUtils";

export const DEFAULT_CLOUD_TTS_PROVIDER = "siliconflow-tts";
export const DEFAULT_LOCAL_TTS_PROVIDER = "genie-tts";

const PRIMARY_CLOUD_TTS_KEYS = new Set([
  "reuse_llm_key",
  "api_key",
  "model",
  "voice",
  "default_voice_id",
  "character_voices",
  "group_id",
  "reference_id",
  "character_reference_ids",
]);

const ADVANCED_LOCAL_TTS_KEYS = new Set([
  "compile_model",
  "half_precision",
  "n_gpu_layers",
  "ctx_size",
  "threads",
  "request_timeout",
  "extra_args",
  "timeout",
  "text_split_method",
  "batch_size",
  "parallel_infer",
  "split_bucket",
  "batch_threshold",
  "super_sampling",
  "max_new_tokens",
  "latency",
  "chunk_length",
  "temperature",
  "top_p",
  "normalize",
]);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "0.0.0.0", "::1", "[::1]"]);

export function isLoopbackHttpUrl(rawUrl: string): boolean {
  const clean = String(rawUrl || "").trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const defaultTtsTranslator: TranslateFn = (key, values) => translateRuntimeMessage(key, values);

export type TtsSetupMode = "off" | "cloud" | "local";

function lookupByAliases(map: Record<string, string> | undefined, aliases: readonly string[]): string {
  const source = map ?? {};
  for (const alias of aliases) {
    const candidate = typeof source[alias] === "string" ? source[alias].trim() : "";
    if (candidate) {
      return candidate;
    }
  }
  const loweredAliases = new Set(aliases.map((alias) => alias.toLowerCase()));
  for (const [key, value] of Object.entries(source)) {
    if (loweredAliases.has(key.trim().toLowerCase())) {
      const candidate = typeof value === "string" ? value.trim() : "";
      if (candidate) {
        return candidate;
      }
    }
  }
  return "";
}

export function isCloudTtsProvider(provider: string): boolean {
  return isCloudTtsProviderSlug(normalizeTtsProvider(provider));
}

export function isManagedCloudTtsProvider(provider: string): boolean {
  return isManagedCloudTtsProviderSlug(normalizeTtsProvider(provider));
}

export function isAllowedTtsProviderOnRestrictedRuntime(
  provider: string,
  options: { allowBrowserSpeech?: boolean } = {},
): boolean {
  const normalized = normalizeTtsProvider(provider);
  if (isMobileAllowedTtsProviderSlug(normalized)) {
    return true;
  }
  return Boolean(options.allowBrowserSpeech && normalized === "browser-speech");
}

export function isLocalTtsProvider(provider: string): boolean {
  const normalized = normalizeTtsProvider(provider);
  if (normalized === "none" || isCloudTtsProviderSlug(normalized)) {
    return false;
  }
  return isServerConfigTtsProviderSlug(normalized) || normalized === "gpt-sovits-api" || Boolean(normalized);
}

export function ttsInheritedLlmProvider(provider: string): string {
  return CLOUD_TTS_LLM_PROVIDER_MAP[normalizeTtsProvider(provider)] ?? "";
}

export function resolveTtsExtraConfig(
  config: Pick<ApiConfig, "tts_extra_configs"> | { tts_extra_configs?: Record<string, Record<string, unknown>> },
  provider: string,
): Record<string, unknown> {
  const map = config.tts_extra_configs ?? {};
  const clean = String(provider || "").trim();
  if (!clean) return {};
  if (map[clean]) return map[clean];
  const normalized = normalizeTtsProvider(clean);
  if (normalized && map[normalized]) return map[normalized];
  const lower = normalized.toLowerCase();
  const matched = Object.entries(map).find(([key]) => key.trim().toLowerCase() === lower);
  return matched?.[1] ?? {};
}

export function effectiveCloudTtsApiKey(
  config: {
    llm_api_key?: Record<string, string>;
    tts_extra_configs?: Record<string, Record<string, unknown>>;
  },
  provider: string,
): string {
  const slug = normalizeTtsProvider(provider);
  const extra = resolveTtsExtraConfig(config, slug);
  const explicitKey = typeof extra.api_key === "string" ? extra.api_key.trim() : "";
  if (explicitKey) {
    return explicitKey;
  }

  const reuseLlmKey = extra.reuse_llm_key !== false;
  if (!reuseLlmKey) {
    return "";
  }

  const aliases = getTtsProviderSpec(slug)?.llmKeyAliases ?? [];
  return lookupByAliases(config.llm_api_key, aliases);
}

export function effectiveCloudTtsBaseUrl(
  config: {
    llm_base_url?: string;
    llm_base_urls?: Record<string, string>;
    llm_provider?: string;
    tts_extra_configs?: Record<string, Record<string, unknown>>;
  },
  provider: string,
): string {
  const slug = normalizeTtsProvider(provider);
  const spec = getTtsProviderSpec(slug);
  const extra = resolveTtsExtraConfig(config, slug);
  const explicitUrl =
    typeof extra.base_url === "string"
      ? extra.base_url.trim()
      : typeof extra.base_api_url === "string"
        ? extra.base_api_url.trim()
        : "";
  if (explicitUrl) {
    return explicitUrl;
  }
  const reuseLlmKey = extra.reuse_llm_key !== false;
  if (reuseLlmKey && spec?.inheritsLlmBaseUrl) {
    const aliases = spec.llmKeyAliases;
    const mappedUrl = lookupByAliases(config.llm_base_urls, aliases);
    if (mappedUrl) {
      return mappedUrl;
    }
    const loweredAliases = new Set(aliases.map((alias) => alias.toLowerCase()));
    const activeLlm = String(config.llm_provider || "").trim();
    if (activeLlm && loweredAliases.has(activeLlm.toLowerCase()) && config.llm_base_url?.trim()) {
      return config.llm_base_url.trim();
    }
  }
  return spec?.defaultCloudBaseUrl ?? "";
}

export function cloudTtsRequiresApiKey(
  config: {
    llm_base_url?: string;
    llm_base_urls?: Record<string, string>;
    llm_provider?: string;
    tts_extra_configs?: Record<string, Record<string, unknown>>;
  },
  provider: string,
): boolean {
  const slug = normalizeTtsProvider(provider);
  const spec = getTtsProviderSpec(slug);
  if (!spec || spec.transportKind !== "managed_cloud") {
    return false;
  }
  if (spec.allowLoopbackWithoutApiKey) {
    return !isLoopbackHttpUrl(effectiveCloudTtsBaseUrl(config, slug));
  }
  return true;
}

function splitSchemaByKeys(
  schema: Record<string, AdapterExtraFieldSchema>,
  predicate: (key: string) => boolean,
): {
  advancedSchema: Record<string, AdapterExtraFieldSchema>;
  primarySchema: Record<string, AdapterExtraFieldSchema>;
} {
  const primarySchema: Record<string, AdapterExtraFieldSchema> = {};
  const advancedSchema: Record<string, AdapterExtraFieldSchema> = {};
  for (const [key, field] of Object.entries(schema)) {
    if (predicate(key)) {
      primarySchema[key] = field;
    } else {
      advancedSchema[key] = field;
    }
  }
  return { advancedSchema, primarySchema };
}

export function splitCloudTtsSchema(schema: Record<string, AdapterExtraFieldSchema>) {
  return splitSchemaByKeys(schema, (key) => PRIMARY_CLOUD_TTS_KEYS.has(key));
}

export function splitLocalTtsSchema(schema: Record<string, AdapterExtraFieldSchema>) {
  return splitSchemaByKeys(schema, (key) => !ADVANCED_LOCAL_TTS_KEYS.has(key));
}

export function ttsProviderSelectOptionsForMode(
  catalog: AdapterCatalog | undefined,
  mode: Exclude<TtsSetupMode, "off">,
  currentValue: string,
  t: TranslateFn = defaultTtsTranslator,
  options?: { allowBrowserSpeech?: boolean; restrictedRuntime?: boolean },
) {
  const wantCloud = mode === "cloud";
  const allowOption = (value: string) =>
    !options?.restrictedRuntime || isAllowedTtsProviderOnRestrictedRuntime(value, options);
  const baseOptions = catalog?.tts?.length
    ? catalog.tts
        .filter(
          (option) =>
            option.value !== "none" && isCloudTtsProvider(option.value) === wantCloud && allowOption(option.value),
        )
        .map((option) => ({
          label: formatTtsProviderLabel(option.value, t, option.label || option.value),
          value: option.value,
        }))
    : ttsProviderOptions
        .filter((option) => isCloudTtsProvider(option.value) === wantCloud && allowOption(option.value))
        .map((option) => ({
          label: resolveFormOptionLabel(option, t),
          value: option.value,
        }));

  const normalizedCurrent = String(currentValue || "").trim();
  if (
    normalizedCurrent &&
    normalizedCurrent !== "none" &&
    isCloudTtsProvider(normalizedCurrent) === wantCloud &&
    allowOption(normalizedCurrent)
  ) {
    return withCurrentOption(baseOptions, normalizedCurrent);
  }
  return baseOptions;
}

export function inferTtsSetupMode(config: Pick<ApiConfig, "tts_provider">): TtsSetupMode {
  const normalized = normalizeTtsProvider(config.tts_provider);
  if (normalized === "none") {
    return "off";
  }
  return isCloudTtsProviderSlug(normalized) ? "cloud" : "local";
}

export function applyTtsSetupMode(
  config: ApiConfig,
  mode: TtsSetupMode,
  installedTtsBundlePath = "",
  preferredLocalProvider = "",
  options?: { allowBrowserSpeech?: boolean; restrictedRuntime?: boolean },
): ApiConfig {
  if (mode === "off") {
    return switchTtsProvider(config, "none", installedTtsBundlePath);
  }
  if (mode === "cloud") {
    const normalized = normalizeTtsProvider(config.tts_provider);
    const allowed =
      isCloudTtsProviderSlug(normalized) &&
      (!options?.restrictedRuntime || isAllowedTtsProviderOnRestrictedRuntime(normalized, options));
    const nextProvider = allowed ? normalized : DEFAULT_CLOUD_TTS_PROVIDER;
    return switchTtsProvider(config, nextProvider, installedTtsBundlePath);
  }
  const raw = String(config.tts_provider || "").trim();
  const normalized = normalizeTtsProvider(raw);
  const preferredNorm = normalizeTtsProvider(preferredLocalProvider);
  const nextProvider =
    raw && raw !== "none" && normalized !== "none" && !isCloudTtsProviderSlug(normalized)
      ? normalized
      : preferredLocalProvider && preferredNorm !== "none" && !isCloudTtsProviderSlug(preferredNorm)
        ? preferredNorm
        : DEFAULT_LOCAL_TTS_PROVIDER;
  return switchTtsProvider(config, nextProvider, installedTtsBundlePath);
}
