import {
  getLlmProviderSpec,
  llmProviderRequiresApiKeyFromSpec,
  llmProviderSupportsFlexFromSpec,
} from "../../shared/config/providerSpecs";
import type { LlmSecondaryModel } from "../../shared/config/generatedConfigTypes";
import type { MessageKey } from "../../shared/i18n/messages";
import type { ApiConfig } from "./types";

/**
 * AI features a model tier can serve. Mirrors `LLM_FEATURES` in `config/models/llm_routing.py`:
 * to add one, add it there (and to its default tier) and add its entry here; the routing dialog then offers it.
 */
export const LLM_ROUTED_FEATURES = [
  { description: "api.schema.llmRouting.memoryDesc", id: "memory", title: "api.schema.llmRouting.memoryTitle" },
  { description: "api.schema.llmRouting.compactDesc", id: "compact", title: "api.schema.llmRouting.compactTitle" },
  {
    description: "api.schema.llmRouting.proactiveDesc",
    id: "proactive",
    title: "api.schema.llmRouting.proactiveTitle",
  },
  {
    description: "api.schema.llmRouting.perceptionDesc",
    id: "perception",
    title: "api.schema.llmRouting.perceptionTitle",
  },
  {
    description: "api.schema.llmRouting.stageCuesDesc",
    id: "stage_cues",
    // A line waits on this request, so it never takes the main chat's slow Flex tier by default.
    inheritsMainFlex: false,
    title: "api.schema.llmRouting.stageCuesTitle",
  },
  {
    description: "api.schema.llmRouting.agentMainDesc",
    id: "agent_main",
    // Task execution has to answer promptly: no slow Flex tier unless its own model asks for it.
    inheritsMainFlex: false,
    title: "api.schema.llmRouting.agentMainTitle",
  },
  {
    description: "api.schema.llmRouting.agentQuickDesc",
    id: "agent_quick",
    inheritsMainFlex: false,
    title: "api.schema.llmRouting.agentQuickTitle",
  },
  {
    description: "api.schema.llmRouting.permissionCheckDesc",
    id: "permission_check",
    inheritsMainFlex: false,
    title: "api.schema.llmRouting.permissionCheckTitle",
  },
] as const satisfies ReadonlyArray<{
  description: MessageKey;
  id: string;
  inheritsMainFlex?: boolean;
  title: MessageKey;
}>;

export type LlmRoutedFeature = (typeof LLM_ROUTED_FEATURES)[number]["id"];

/** Mirrors `inherits_main_flex` in `config/models/llm_routing.py`. */
export function featureInheritsMainFlex(featureId: LlmRoutedFeature): boolean {
  const spec = LLM_ROUTED_FEATURES.find((feature) => feature.id === featureId);
  return !(spec && "inheritsMainFlex" in spec && spec.inheritsMainFlex === false);
}

export interface ConfiguredLlmProviderInfo {
  baseUrl: string;
  defaultModel: string;
  hasApiKey: boolean;
  isMain: boolean;
  provider: string;
  supportsFlex: boolean;
}

export function secondaryModelsOf(draft: ApiConfig): LlmSecondaryModel[] {
  return Array.isArray(draft.llm_secondary_models) ? draft.llm_secondary_models : [];
}

export function providerSavedModel(draft: ApiConfig, provider: string): string {
  const saved = String(draft.llm_model?.[provider] ?? "").trim();
  if (saved) {
    return saved;
  }
  const spec = getLlmProviderSpec(provider);
  return spec?.defaultModels[0] ?? spec?.placeholderModel ?? "";
}

export function isProviderConfigured(draft: ApiConfig, provider: string): boolean {
  const clean = provider.trim();
  if (!clean) {
    return false;
  }
  if (clean === String(draft.llm_provider ?? "").trim()) {
    return true;
  }
  if (llmProviderRequiresApiKeyFromSpec(clean)) {
    return Boolean(String(draft.llm_api_key?.[clean] ?? "").trim());
  }
  return Boolean(String(draft.llm_model?.[clean] ?? "").trim() || String(draft.llm_base_urls?.[clean] ?? "").trim());
}

export function getConfiguredLlmProviders(
  draft: ApiConfig,
  catalogProviderIds: readonly string[] = [],
): ConfiguredLlmProviderInfo[] {
  const mainProvider = String(draft.llm_provider ?? "").trim();
  const candidates: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (raw: string | undefined) => {
    const clean = String(raw ?? "").trim();
    if (!clean || seen.has(clean)) {
      return;
    }
    seen.add(clean);
    candidates.push(clean);
  };

  addCandidate(mainProvider);
  for (const key of Object.keys(draft.llm_api_key ?? {})) addCandidate(key);
  for (const key of Object.keys(draft.llm_base_urls ?? {})) addCandidate(key);
  for (const key of Object.keys(draft.llm_model ?? {})) addCandidate(key);
  for (const id of catalogProviderIds) addCandidate(id);

  return candidates
    .filter((provider) => isProviderConfigured(draft, provider))
    .map((provider) => {
      const spec = getLlmProviderSpec(provider);
      const baseUrl =
        String(draft.llm_base_urls?.[provider] ?? "").trim() ||
        (provider === mainProvider ? String(draft.llm_base_url ?? "").trim() : "") ||
        spec?.defaultBaseUrl ||
        "";
      return {
        baseUrl,
        defaultModel: providerSavedModel(draft, provider),
        hasApiKey: Boolean(String(draft.llm_api_key?.[provider] ?? "").trim()),
        isMain: provider === mainProvider,
        provider,
        supportsFlex: llmProviderSupportsFlexFromSpec(provider),
      };
    });
}

/** Features that run on a model or Flex switch of their own, plus the main chat's Flex. */
export function countActiveLlmRoutingOverrides(draft: ApiConfig): number {
  const mainProvider = String(draft.llm_provider ?? "").trim();
  const mainFlexCount = draft.llm_main_flex === true && llmProviderSupportsFlexFromSpec(mainProvider) ? 1 : 0;
  const routed = secondaryModelsOf(draft).filter(
    (entry) =>
      Boolean(String(entry.provider ?? "").trim()) ||
      (entry.flex === true && llmProviderSupportsFlexFromSpec(mainProvider)),
  );
  return routed.reduce((count, entry) => count + (entry.features ?? []).length, mainFlexCount);
}
