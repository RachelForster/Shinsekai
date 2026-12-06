import type { LlmQuickPreset } from "../../entities/config/llmQuickPresets";
import type { ApiConfig, Character } from "../../entities/config/types";
import type { PluginCatalogItem, PluginManifest } from "../../entities/plugin/types";
import {
  LLM_PROVIDER_DOUBAO,
  LLM_PROVIDER_GROQ,
  LLM_PROVIDER_MODELSCOPE,
  LLM_PROVIDER_QWEN,
  LLM_PROVIDER_SILICONFLOW,
  LLM_PROVIDER_ZHIPU,
} from "../../shared/constants";
import type { TranslateFn } from "../../shared/i18n";
import { isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";
import { normalizeProviderBaseUrls, normalizeTtsProvider } from "../api-settings/apiSettingsUtils";
import {
  cloudTtsRequiresApiKey,
  effectiveCloudTtsApiKey,
  isManagedCloudTtsProvider,
} from "../api-settings/ttsSetupUtils";

export type OnboardingStepId = "api" | "plugins" | "characters" | "backgrounds" | "complete";
export type PluginPresetId = "heartbeat" | "browser";

export interface PluginPreset {
  body: string;
  dependencies: string[];
  excludedKeywords?: string[];
  guide: string;
  id: PluginPresetId;
  keywords: string[];
  title: string;
}

const DEFAULT_MODEL_PLACEHOLDERS: Record<string, string> = {
  Deepseek: "deepseek-chat",
  ChatGPT: "gpt-4o-mini",
  Gemini: "gemini-2.5-flash",
  Claude: "claude-sonnet-4-5",
  Ollama: "qwen2.5:7b",
  Moonshot: "moonshot-v1-8k",
  OpenRouter: "openai/gpt-4o-mini",
  [LLM_PROVIDER_SILICONFLOW]: "deepseek-ai/DeepSeek-V3",
  [LLM_PROVIDER_ZHIPU]: "glm-4-flash",
  [LLM_PROVIDER_MODELSCOPE]: "Qwen/Qwen2.5-72B-Instruct",
  [LLM_PROVIDER_GROQ]: "llama-3.3-70b-versatile",
  [LLM_PROVIDER_DOUBAO]: "doubao-1-5-pro-32k",
  [LLM_PROVIDER_QWEN]: "qwen-plus",
};

export function providerRequiresApiKey(provider: string): boolean {
  return provider.trim().toLowerCase() !== "ollama";
}

export function defaultModelPlaceholder(provider: string): string {
  return DEFAULT_MODEL_PLACEHOLDERS[provider.trim()] ?? "deepseek-chat";
}

export function activeProviderValue(record: Record<string, string> | undefined, provider: string): string {
  return record?.[provider] ?? "";
}

export function updateProviderValue(
  record: Record<string, string> | undefined,
  provider: string,
  value: string,
): Record<string, string> {
  return { ...(record ?? {}), [provider]: value };
}

export function isLlmDraftComplete(
  draft: Pick<ApiConfig, "llm_provider" | "llm_base_url" | "llm_api_key" | "llm_model">,
): boolean {
  const provider = (draft.llm_provider || "").trim();
  const baseUrl = String(draft.llm_base_url ?? "").trim();
  const model = activeProviderValue(draft.llm_model, provider).trim();
  const apiKey = activeProviderValue(draft.llm_api_key, provider).trim();
  return Boolean(provider && baseUrl && model && (!providerRequiresApiKey(provider) || apiKey));
}

export function isPersistedLlmConfigured(apiConfig: ApiConfig | undefined): boolean {
  if (!apiConfig) {
    return false;
  }
  const normalized = normalizeProviderBaseUrls(apiConfig);
  return isLlmDraftComplete(normalized);
}

export function formatPersistedLlmSummary(apiConfig: ApiConfig | undefined): string {
  if (!apiConfig) {
    return "";
  }
  const normalized = normalizeProviderBaseUrls(apiConfig);
  if (!isLlmDraftComplete(normalized)) {
    return "";
  }
  const provider = normalized.llm_provider.trim();
  const model = activeProviderValue(normalized.llm_model, provider).trim();
  return `${provider} · ${model}`;
}

export function llmConfigKey(config: ApiConfig | null | undefined): string {
  if (!config) {
    return "";
  }
  const provider = (config.llm_provider || "").trim();
  return JSON.stringify([
    provider,
    (config.llm_base_url ?? "").trim(),
    activeProviderValue(config.llm_api_key, provider),
    activeProviderValue(config.llm_model, provider).trim(),
  ]);
}

export function llmAutoFetchKey(
  config: Pick<ApiConfig, "llm_provider" | "llm_base_url" | "llm_api_key"> | null | undefined,
): string {
  if (!config) {
    return "";
  }
  const provider = (config.llm_provider || "").trim();
  return JSON.stringify([
    provider,
    (config.llm_base_url ?? "").trim(),
    activeProviderValue(config.llm_api_key, provider).trim(),
  ]);
}

export function mergeLlmFieldsIntoConfig(base: ApiConfig, draft: ApiConfig): ApiConfig {
  const provider = (draft.llm_provider || "").trim() || base.llm_provider;
  const baseUrl = (draft.llm_base_url ?? "").trim();
  const baseUrls = { ...(base.llm_base_urls ?? {}), ...(draft.llm_base_urls ?? {}) };
  if (provider && baseUrl) {
    baseUrls[provider] = baseUrl;
  }
  return {
    ...base,
    llm_api_key: { ...(base.llm_api_key ?? {}), ...(draft.llm_api_key ?? {}) },
    llm_base_url: baseUrl,
    llm_base_urls: baseUrls,
    llm_model: { ...(base.llm_model ?? {}), ...(draft.llm_model ?? {}) },
    llm_provider: provider,
  };
}

const CLOUD_TTS_DISPLAY_NAMES: Record<string, string> = {
  "browser-speech": "Browser Speech",
  cosyvoice: "CosyVoice",
  "elevenlabs-tts": "ElevenLabs",
  "fish-audio-cloud": "Fish Audio Cloud",
  "minimax-tts": "MiniMax Speech",
  "openai-tts": "OpenAI Speech",
  "qwen-tts": "Qwen TTS",
  "siliconflow-tts": "SiliconFlow Speech",
};

export function formatConfiguredTtsProviderLabel(apiConfig: ApiConfig | null | undefined): string | null {
  const rawProvider = String(apiConfig?.tts_provider ?? "").trim();
  if (!rawProvider) {
    return null;
  }
  const normalized = normalizeTtsProvider(rawProvider);
  if (normalized === "none" || normalized === "qwen3-tts-gguf") {
    return null;
  }
  if (isManagedCloudTtsProvider(normalized)) {
    return apiConfig &&
      (!cloudTtsRequiresApiKey(apiConfig, normalized) || effectiveCloudTtsApiKey(apiConfig, normalized))
      ? (CLOUD_TTS_DISPLAY_NAMES[normalized] ?? normalized)
      : null;
  }
  if (normalized === "cosyvoice") {
    const key = String(apiConfig?.tts_extra_configs?.cosyvoice?.api_key ?? "").trim();
    return key ? "CosyVoice" : null;
  }
  if (normalized === "browser-speech") {
    return "Browser Speech";
  }
  if (normalized === "genie-tts" || normalized === "gpt-sovits" || normalized === "index-tts") {
    const workPath =
      String(apiConfig?.tts_work_paths?.[normalized] ?? "").trim() ||
      String(apiConfig?.gpt_sovits_api_path ?? "").trim();
    if (!workPath) {
      return null;
    }
    if (normalized === "genie-tts") return "Genie TTS";
    if (normalized === "gpt-sovits") return "GPT-SoVITS";
    return "IndexTTS";
  }
  if (normalized === "fish-audio-gguf") {
    const url =
      String(apiConfig?.tts_server_urls?.[normalized] ?? "").trim() || String(apiConfig?.gpt_sovits_url ?? "").trim();
    const workPath =
      String(apiConfig?.tts_work_paths?.[normalized] ?? "").trim() ||
      String(apiConfig?.gpt_sovits_api_path ?? "").trim();
    return url || workPath ? "Fish Audio (Local GGUF)" : null;
  }
  if (normalized === "fish-audio-local") {
    const url =
      String(apiConfig?.tts_server_urls?.[normalized] ?? "").trim() || String(apiConfig?.gpt_sovits_url ?? "").trim();
    const workPath =
      String(apiConfig?.tts_work_paths?.[normalized] ?? "").trim() ||
      String(apiConfig?.gpt_sovits_api_path ?? "").trim();
    return url || workPath ? "Fish Audio (Local Server)" : null;
  }
  if (normalized === "kaggle-gpt-sovits") {
    const url =
      String(apiConfig?.tts_server_urls?.[normalized] ?? "").trim() || String(apiConfig?.gpt_sovits_url ?? "").trim();
    return url ? "Kaggle GPT-SoVITS" : null;
  }
  return null;
}

export function getAiCharacters(characters: readonly Character[]): Character[] {
  return characters.filter((item) => !isSelfPersonaCharacter(item));
}

export function splitKeywords(csv: string): string[] {
  return csv
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeSearchText(value: string) {
  return value.toLowerCase().replace(/[_-]+/g, " ");
}

function pluginSearchText(plugin: PluginCatalogItem) {
  return normalizeSearchText(
    [
      plugin.id,
      plugin.name,
      plugin.displayName,
      plugin.description,
      plugin.shortDescription,
      plugin.entry,
      plugin.repo,
      ...(plugin.tags ?? []),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

function pluginIdentityText(plugin: PluginCatalogItem) {
  return normalizeSearchText(
    [plugin.id, plugin.name, plugin.displayName, plugin.entry, plugin.repo, ...(plugin.tags ?? [])]
      .filter(Boolean)
      .join(" "),
  );
}

export function pluginTitle(plugin: PluginCatalogItem) {
  const raw = plugin as PluginCatalogItem & { display_name?: string; title?: string };
  return plugin.displayName || raw.display_name || raw.title || plugin.name || plugin.id || plugin.entry;
}

function pluginMatchScore(plugin: PluginCatalogItem, preset: PluginPreset) {
  const identity = pluginIdentityText(plugin);
  const text = pluginSearchText(plugin);
  if (preset.excludedKeywords?.some((keyword) => text.includes(normalizeSearchText(keyword)))) {
    return 0;
  }
  return preset.keywords.reduce((score, keyword) => {
    const normalized = normalizeSearchText(keyword);
    if (identity.includes(normalized)) {
      return score + 3;
    }
    if (text.includes(normalized)) {
      return score + 1;
    }
    return score;
  }, 0);
}

export function findPluginMatch(catalog: PluginCatalogItem[], preset: PluginPreset) {
  let best: { plugin: PluginCatalogItem; score: number } | null = null;
  for (const plugin of catalog) {
    const score = pluginMatchScore(plugin, preset);
    if (score > 0 && (!best || score > best.score)) {
      best = { plugin, score };
    }
  }
  return best?.plugin;
}

export function pluginHasConfig(plugin: PluginManifest | null | undefined) {
  return Boolean(plugin && ((plugin.settingsPages ?? []).length || (plugin.toolsTabs ?? []).length));
}

export function findReloadedPlugin(plugin: PluginManifest, plugins: PluginManifest[]) {
  return (
    plugins.find((item) => item.id === plugin.id) ??
    plugins.find((item) => item.entry && item.entry === plugin.entry) ??
    plugins.find((item) => item.title && item.title === plugin.title)
  );
}

function pluginManifestText(plugin: PluginManifest) {
  return normalizeSearchText(
    [
      plugin.id,
      plugin.title,
      plugin.description,
      plugin.entry,
      plugin.directory,
      plugin.install?.entry,
      plugin.install?.repo,
      plugin.install?.sourceLabel,
      ...(plugin.settingsPages ?? []),
      ...(plugin.toolsTabs ?? []),
      ...(plugin.slots ?? []),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

function installedPluginMatchScore(plugin: PluginManifest, preset: PluginPreset) {
  const text = pluginManifestText(plugin);
  if (preset.excludedKeywords?.some((keyword) => text.includes(normalizeSearchText(keyword)))) {
    return 0;
  }
  return preset.keywords.reduce((score, keyword) => {
    return text.includes(normalizeSearchText(keyword)) ? score + 1 : score;
  }, 0);
}

export function findInstalledPresetPlugin(plugins: PluginManifest[], preset: PluginPreset) {
  let best: { plugin: PluginManifest; score: number } | null = null;
  for (const plugin of plugins) {
    const score = installedPluginMatchScore(plugin, preset);
    if (score > 0 && (!best || score > best.score)) {
      best = { plugin, score };
    }
  }
  return best?.plugin;
}

export type ModelFetchStatus =
  | { kind: "idle" }
  | { kind: "loading" }
  | { count: number; kind: "fetched" }
  | { kind: "empty" }
  | { detail: string; kind: "error" };

export interface ModelFieldHelp {
  text: string;
  tone: "info" | "muted" | "error";
}

export function resolveModelFieldHelp(status: ModelFetchStatus, t: TranslateFn): ModelFieldHelp | null {
  switch (status.kind) {
    case "loading":
      return { text: t("onboarding.api.fetchingModels"), tone: "info" };
    case "fetched":
      return { text: t("onboarding.api.modelsFetched", { count: status.count }), tone: "info" };
    case "empty":
      return { text: t("onboarding.api.modelsEmpty"), tone: "muted" };
    case "error":
      return {
        text: status.detail
          ? t("onboarding.api.modelsFetchFailed", { detail: status.detail })
          : t("onboarding.api.modelsFetchFailedNoDetail"),
        tone: "error",
      };
    default:
      return null;
  }
}

export function applyLlmQuickPresetToConfig(current: ApiConfig, preset: LlmQuickPreset): ApiConfig {
  return {
    ...current,
    llm_base_url: preset.baseUrl,
    llm_base_urls: updateProviderValue(current.llm_base_urls, preset.provider, preset.baseUrl),
    llm_model: updateProviderValue(current.llm_model, preset.provider, preset.model),
    llm_provider: preset.provider,
  };
}
