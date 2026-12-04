import type { ApiConfig, Character } from "../../entities/config/types";
import type { PluginCatalogItem, PluginManifest } from "../../entities/plugin/types";
import { LLM_PROVIDER_DOUBAO, LLM_PROVIDER_QWEN, LLM_PROVIDER_SILICONFLOW } from "../../shared/constants";
import { isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";
import { normalizeProviderBaseUrls } from "../api-settings/apiSettingsUtils";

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
