import {
  getLlmProviderSpec,
  llmProviderRequiresApiKeyFromSpec,
  llmProviderSupportsFlexFromSpec,
} from "../../shared/config/providerSpecs";
import type { LlmSecondaryModel } from "../../shared/config/generatedConfigTypes";
import type { MessageKey } from "../../shared/i18n/messages";
import type { ApiConfig } from "./types";

/**
 * AI features a secondary model can serve. Mirrors `LLM_FEATURES` in `config/models/llm_routing.py`:
 * to add one, add it there and add its entry here; the routing dialog then offers one more row.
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
] as const satisfies ReadonlyArray<{ description: MessageKey; id: string; title: MessageKey }>;

export type LlmRoutedFeature = (typeof LLM_ROUTED_FEATURES)[number]["id"];

export interface LlmFeatureRouteState {
  apiKey: string;
  baseUrl: string;
  flex: boolean;
  flexStandardFallback: boolean;
  isCustomFlex: boolean;
  model: string;
  provider: string;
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

export function featureRouteOf(draft: ApiConfig, featureId: LlmRoutedFeature): LlmFeatureRouteState {
  const mainProvider = String(draft.llm_provider ?? "").trim();
  const mainFlex = draft.llm_main_flex === true && llmProviderSupportsFlexFromSpec(mainProvider);
  const mainFlexFallback = mainFlex && draft.llm_main_flex_standard_fallback === true;
  const secondary = secondaryModelsOf(draft).find((entry) => (entry.features ?? []).includes(featureId));
  if (!secondary) {
    return {
      apiKey: "",
      baseUrl: "",
      flex: mainFlex,
      flexStandardFallback: mainFlexFallback,
      isCustomFlex: false,
      model: "",
      provider: "",
    };
  }
  const provider = String(secondary.provider ?? "").trim();
  const effectiveProvider = provider || mainProvider;
  const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
  const flex = supportsFlex && secondary.flex === true;
  const flexStandardFallback = flex && secondary.flex_standard_fallback === true;
  return {
    apiKey: String(secondary.api_key ?? "").trim(),
    baseUrl: String(secondary.base_url ?? "").trim(),
    flex,
    flexStandardFallback,
    isCustomFlex: !provider && (flex !== mainFlex || flexStandardFallback !== mainFlexFallback),
    model: String(secondary.model ?? "").trim(),
    provider,
  };
}

export function buildFeatureRouteMap(draft: ApiConfig): Record<LlmRoutedFeature, LlmFeatureRouteState> {
  return {
    compact: featureRouteOf(draft, "compact"),
    memory: featureRouteOf(draft, "memory"),
    perception: featureRouteOf(draft, "perception"),
    proactive: featureRouteOf(draft, "proactive"),
  };
}

export function buildSecondaryModelsFromFeatureRoutes(
  routes: Record<LlmRoutedFeature, LlmFeatureRouteState>,
  mainProvider: string,
  mainFlex: boolean,
  mainFlexFallback: boolean,
): LlmSecondaryModel[] {
  const mainSupportsFlex = llmProviderSupportsFlexFromSpec(mainProvider);
  const effectiveMainFlex = mainSupportsFlex && mainFlex;
  const effectiveMainFallback = effectiveMainFlex && mainFlexFallback;

  const grouped = new Map<string, LlmSecondaryModel>();
  let serial = 1;

  for (const spec of LLM_ROUTED_FEATURES) {
    const route = routes[spec.id];
    const provider = route.provider.trim();
    const effectiveProvider = provider || mainProvider;
    const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
    const flex = supportsFlex && route.flex;
    const flexStandardFallback = flex && route.flexStandardFallback;

    if (!provider && flex === effectiveMainFlex && flexStandardFallback === effectiveMainFallback) {
      continue;
    }

    const apiKey = provider ? route.apiKey.trim() : "";
    const baseUrl = provider ? route.baseUrl.trim() : "";
    const model = provider ? route.model.trim() : "";
    const groupKey = [provider, model, baseUrl, apiKey, flex ? "1" : "0", flexStandardFallback ? "1" : "0"].join("\0");

    const existing = grouped.get(groupKey);
    if (existing) {
      existing.features.push(spec.id);
      continue;
    }
    grouped.set(groupKey, {
      api_key: apiKey,
      base_url: baseUrl,
      features: [spec.id],
      flex,
      flex_standard_fallback: flexStandardFallback,
      id: `route-${serial}`,
      model,
      name: "",
      provider,
    });
    serial += 1;
  }

  return Array.from(grouped.values());
}

export function applyProviderToAllFeatures(
  routes: Record<LlmRoutedFeature, LlmFeatureRouteState>,
  provider: string,
  model: string,
  mainProvider: string,
  mainFlex: boolean,
  mainFlexFallback: boolean,
): Record<LlmRoutedFeature, LlmFeatureRouteState> {
  const cleanProvider = provider.trim();
  const effectiveProvider = cleanProvider || mainProvider;
  const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
  const next = { ...routes };
  for (const spec of LLM_ROUTED_FEATURES) {
    const current = routes[spec.id];
    const flex = cleanProvider ? supportsFlex && current.flex : supportsFlex && mainFlex;
    const flexStandardFallback = cleanProvider ? flex && current.flexStandardFallback : flex && mainFlexFallback;
    next[spec.id] = {
      apiKey: "",
      baseUrl: "",
      flex,
      flexStandardFallback,
      isCustomFlex: false,
      model: cleanProvider ? model.trim() : "",
      provider: cleanProvider,
    };
  }
  return next;
}

export function countActiveLlmRoutingOverrides(draft: ApiConfig): number {
  const mainProvider = String(draft.llm_provider ?? "").trim();
  const mainFlexCount = draft.llm_main_flex === true && llmProviderSupportsFlexFromSpec(mainProvider) ? 1 : 0;
  const routes = buildFeatureRouteMap(draft);
  const featureCount = LLM_ROUTED_FEATURES.filter((spec) => {
    const route = routes[spec.id];
    return Boolean(route.provider) || route.isCustomFlex;
  }).length;
  return mainFlexCount + featureCount;
}
