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

/** The Flex switches a feature has while it follows the main chat model. */
export function inheritedFlex(
  featureId: LlmRoutedFeature,
  mainFlex: boolean,
  mainFlexFallback: boolean,
): { flex: boolean; flexStandardFallback: boolean } {
  const flex = mainFlex && featureInheritsMainFlex(featureId);
  return { flex, flexStandardFallback: flex && mainFlexFallback };
}

export interface LlmFeatureRouteState {
  apiKey: string;
  baseUrl: string;
  flex: boolean;
  flexStandardFallback: boolean;
  isCustomFlex: boolean;
  model: string;
  name?: string;
  provider: string;
  sourceId?: string;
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
  const inherited = inheritedFlex(featureId, mainFlex, mainFlexFallback);
  const secondary = secondaryModelsOf(draft).find((entry) => (entry.features ?? []).includes(featureId));
  if (!secondary) {
    return {
      apiKey: "",
      baseUrl: "",
      ...inherited,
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
    isCustomFlex: !provider && (flex !== inherited.flex || flexStandardFallback !== inherited.flexStandardFallback),
    model: String(secondary.model ?? "").trim(),
    name: String(secondary.name ?? "").trim(),
    provider,
    sourceId: String(secondary.id ?? "").trim(),
  };
}

export function buildFeatureRouteMap(draft: ApiConfig): Record<LlmRoutedFeature, LlmFeatureRouteState> {
  return Object.fromEntries(LLM_ROUTED_FEATURES.map((spec) => [spec.id, featureRouteOf(draft, spec.id)])) as Record<
    LlmRoutedFeature,
    LlmFeatureRouteState
  >;
}

function cleanText(raw: unknown): string {
  return String(raw ?? "").trim();
}

function slotSignature(entry: { api_key?: unknown; base_url?: unknown; model?: unknown; provider?: unknown }): string {
  return [cleanText(entry.provider), cleanText(entry.model), cleanText(entry.base_url), cleanText(entry.api_key)].join(
    "\0",
  );
}

function hasCustomIdentityOrCredentials(entry: LlmSecondaryModel): boolean {
  return Boolean(cleanText(entry.name) || cleanText(entry.api_key) || cleanText(entry.base_url));
}

export function buildSecondaryModelsFromFeatureRoutes(
  routes: Record<LlmRoutedFeature, LlmFeatureRouteState>,
  mainProvider: string,
  mainFlex: boolean,
  mainFlexFallback: boolean,
  existingSecondaryModels: readonly LlmSecondaryModel[] = [],
): LlmSecondaryModel[] {
  const mainSupportsFlex = llmProviderSupportsFlexFromSpec(mainProvider);
  const effectiveMainFlex = mainSupportsFlex && mainFlex;
  const effectiveMainFallback = effectiveMainFlex && mainFlexFallback;
  const knownFeatureIds = new Set<string>(LLM_ROUTED_FEATURES.map((spec) => spec.id));

  const existingBySignature = new Map<string, LlmSecondaryModel>();
  for (const existing of existingSecondaryModels) {
    const sig = slotSignature(existing);
    if (!existingBySignature.has(sig) || (!cleanText(existingBySignature.get(sig)?.name) && cleanText(existing.name))) {
      existingBySignature.set(sig, existing);
    }
  }

  const usedIds = new Set<string>();
  let serial = 1;
  const allocateId = (preferredId?: string): string => {
    const candidate = cleanText(preferredId);
    if (candidate && !usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
    while (usedIds.has(`route-${serial}`)) {
      serial += 1;
    }
    const generated = `route-${serial}`;
    serial += 1;
    usedIds.add(generated);
    return generated;
  };

  const grouped = new Map<string, LlmSecondaryModel>();
  const activeSignatures = new Set<string>();

  for (const spec of LLM_ROUTED_FEATURES) {
    const route = routes[spec.id];
    const provider = route.provider.trim();
    const effectiveProvider = provider || mainProvider;
    const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
    const flex = supportsFlex && route.flex;
    const flexStandardFallback = flex && route.flexStandardFallback;

    const inherited = inheritedFlex(spec.id, effectiveMainFlex, effectiveMainFallback);
    if (!provider && flex === inherited.flex && flexStandardFallback === inherited.flexStandardFallback) {
      continue;
    }

    const apiKey = provider ? route.apiKey.trim() : "";
    const baseUrl = provider ? route.baseUrl.trim() : "";
    const model = provider ? route.model.trim() : "";
    const groupKey = [provider, model, baseUrl, apiKey, flex ? "1" : "0", flexStandardFallback ? "1" : "0"].join("\0");

    const existingGroup = grouped.get(groupKey);
    if (existingGroup) {
      existingGroup.features.push(spec.id);
      if (!existingGroup.name && cleanText(route.name)) {
        existingGroup.name = cleanText(route.name);
      }
      continue;
    }

    const sig = slotSignature({ api_key: apiKey, base_url: baseUrl, model, provider });
    const matchedExisting = existingBySignature.get(sig);
    const preservedName = cleanText(route.name) || cleanText(matchedExisting?.name);
    const entry: LlmSecondaryModel = {
      api_key: apiKey,
      base_url: baseUrl,
      features: [spec.id],
      flex,
      flex_standard_fallback: flexStandardFallback,
      id: allocateId(route.sourceId),
      model,
      name: preservedName,
      provider,
    };
    grouped.set(groupKey, entry);
    activeSignatures.add(sig);
  }

  const result = Array.from(grouped.values());
  const preservedSignatures = new Set<string>();

  for (const existing of existingSecondaryModels) {
    const sig = slotSignature(existing);
    const unknownFeatures = (existing.features ?? []).filter((feature) => !knownFeatureIds.has(feature));
    if (unknownFeatures.length > 0) {
      result.push({
        api_key: cleanText(existing.api_key),
        base_url: cleanText(existing.base_url),
        features: unknownFeatures,
        flex: Boolean(existing.flex),
        flex_standard_fallback: Boolean(existing.flex && existing.flex_standard_fallback),
        id: cleanText(existing.id) ? allocateId(existing.id) : "",
        model: cleanText(existing.model),
        name: cleanText(existing.name),
        provider: cleanText(existing.provider),
      });
      preservedSignatures.add(`${sig}\0${cleanText(existing.name)}`);
      continue;
    }

    if (!hasCustomIdentityOrCredentials(existing) || activeSignatures.has(sig)) {
      continue;
    }
    const dedupKey = `${sig}\0${cleanText(existing.name)}`;
    if (preservedSignatures.has(dedupKey)) {
      continue;
    }
    preservedSignatures.add(dedupKey);
    result.push({
      api_key: cleanText(existing.api_key),
      base_url: cleanText(existing.base_url),
      features: [],
      flex: Boolean(existing.flex),
      flex_standard_fallback: Boolean(existing.flex && existing.flex_standard_fallback),
      id: cleanText(existing.id) ? allocateId(existing.id) : "",
      model: cleanText(existing.model),
      name: cleanText(existing.name),
      provider: cleanText(existing.provider),
    });
  }

  return result;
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
  const cleanModel = model.trim();
  const effectiveProvider = cleanProvider || mainProvider;
  const supportsFlex = llmProviderSupportsFlexFromSpec(effectiveProvider);
  const next = { ...routes };
  for (const spec of LLM_ROUTED_FEATURES) {
    const current = routes[spec.id];
    const keepsSameProvider = Boolean(cleanProvider) && current.provider.trim() === cleanProvider;
    const inherited = inheritedFlex(spec.id, supportsFlex && mainFlex, mainFlexFallback);
    const flex = cleanProvider ? supportsFlex && current.flex : inherited.flex;
    const flexStandardFallback = cleanProvider ? flex && current.flexStandardFallback : inherited.flexStandardFallback;
    next[spec.id] = {
      apiKey: keepsSameProvider ? current.apiKey : "",
      baseUrl: keepsSameProvider ? current.baseUrl : "",
      flex,
      flexStandardFallback,
      isCustomFlex: false,
      model: cleanProvider ? cleanModel || (keepsSameProvider ? current.model : "") : "",
      name: keepsSameProvider ? (current.name ?? "") : "",
      provider: cleanProvider,
      sourceId: keepsSameProvider ? (current.sourceId ?? "") : "",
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
