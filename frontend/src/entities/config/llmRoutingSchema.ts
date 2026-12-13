import { llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import type { FormFieldSchema, FormGroupSchema, FormOption } from "../../shared/form-schema";
import type { MessageKey } from "../../shared/i18n/messages";
import { llmProviderOptions } from "./providerOptions";
import type { ApiConfig } from "./types";

/**
 * Mirrors `config/models/llm_routing.py` (`LlmFeatureId`). Every feature slot owns
 * `llm_route_<feature>_{provider,base_url,api_key,model,flex}`; an empty provider follows the main chat model.
 */
export const LLM_ROUTED_FEATURES = ["memory", "compact", "proactive", "perception"] as const;

export type LlmRoutedFeature = (typeof LLM_ROUTED_FEATURES)[number];

/** Group ids rendered on the LLM settings panel (Python runtime only). */
export const LLM_ROUTING_GROUP_IDS: readonly string[] = [
  "llm-routing",
  ...LLM_ROUTED_FEATURES.map((feature) => `llm-route-${feature}`),
];

const FEATURE_TEXT_KEYS: Record<LlmRoutedFeature, { description: MessageKey; title: MessageKey }> = {
  compact: { description: "api.schema.llmRouting.compactDesc", title: "api.schema.llmRouting.compactTitle" },
  memory: { description: "api.schema.llmRouting.memoryDesc", title: "api.schema.llmRouting.memoryTitle" },
  perception: {
    description: "api.schema.llmRouting.perceptionDesc",
    title: "api.schema.llmRouting.perceptionTitle",
  },
  proactive: { description: "api.schema.llmRouting.proactiveDesc", title: "api.schema.llmRouting.proactiveTitle" },
};

function routeField(feature: LlmRoutedFeature, suffix: string): keyof ApiConfig {
  return `llm_route_${feature}_${suffix}` as keyof ApiConfig;
}

/** The provider a slot actually calls: its own, or the main chat provider when it follows main. */
export function routeEffectiveProvider(draft: ApiConfig, feature: LlmRoutedFeature): string {
  return String(draft[routeField(feature, "provider")] ?? "").trim() || String(draft.llm_provider ?? "");
}

function flexFields(
  flexName: keyof ApiConfig,
  fallbackName: keyof ApiConfig,
  descriptionKey: MessageKey,
  labelKey: MessageKey,
  provider: (draft: ApiConfig) => string,
): Array<FormFieldSchema<ApiConfig>> {
  const unsupported = (draft: ApiConfig) => !llmProviderSupportsFlexFromSpec(provider(draft));
  return [
    {
      descriptionKey,
      disabledReasonKey: "api.schema.llmRouting.flexUnsupported",
      disabledWhen: unsupported,
      labelKey,
      name: flexName,
      type: "checkbox",
    },
    {
      descriptionKey: "api.schema.llmRouting.flexStandardFallbackDesc",
      labelKey: "api.schema.llmRouting.flexStandardFallback",
      name: fallbackName,
      type: "checkbox",
      visibleWhen: (draft) => draft[flexName] === true && !unsupported(draft),
    },
  ];
}

function featureFields(feature: LlmRoutedFeature): Array<FormFieldSchema<ApiConfig>> {
  const providerName = routeField(feature, "provider");
  const hasOwnProvider = (draft: ApiConfig) => String(draft[providerName] ?? "").trim() !== "";
  return [
    {
      descriptionKey: "api.schema.llmRouting.providerDesc",
      labelKey: "api.schema.llmRouting.provider",
      name: providerName,
      options: [{ labelKey: "api.schema.llmRouting.followMain", value: "" }, ...llmProviderOptions],
      type: "select",
    },
    {
      labelKey: "api.schema.llmRouting.baseUrl",
      name: routeField(feature, "base_url"),
      placeholderKey: "api.schema.llmRouting.baseUrlPlaceholder",
      type: "url",
      visibleWhen: hasOwnProvider,
    },
    {
      labelKey: "api.schema.llmRouting.apiKey",
      name: routeField(feature, "api_key"),
      placeholderKey: "api.schema.llmRouting.apiKeyPlaceholder",
      type: "password",
      visibleWhen: hasOwnProvider,
    },
    {
      labelKey: "api.schema.llmRouting.model",
      name: routeField(feature, "model"),
      placeholderKey: "api.schema.llmRouting.modelPlaceholder",
      type: "text",
      visibleWhen: hasOwnProvider,
    },
    ...flexFields(
      routeField(feature, "flex"),
      routeField(feature, "flex_standard_fallback"),
      "api.schema.llmRouting.flexDesc",
      "api.schema.llmRouting.flex",
      (draft) => routeEffectiveProvider(draft, feature),
    ),
  ];
}

export const llmRoutingFormGroups: Array<FormGroupSchema<ApiConfig>> = [
  {
    columns: 1,
    descriptionKey: "api.schema.llmRouting.description",
    fields: flexFields(
      "llm_main_flex",
      "llm_main_flex_standard_fallback",
      "api.schema.llmRouting.mainFlexDesc",
      "api.schema.llmRouting.mainFlex",
      (draft) => String(draft.llm_provider ?? ""),
    ),
    id: "llm-routing",
    titleKey: "api.schema.llmRouting.title",
  },
  ...LLM_ROUTED_FEATURES.map(
    (feature): FormGroupSchema<ApiConfig> => ({
      columns: 1,
      descriptionKey: FEATURE_TEXT_KEYS[feature].description,
      fields: featureFields(feature),
      id: `llm-route-${feature}`,
      titleKey: FEATURE_TEXT_KEYS[feature].title,
    }),
  ),
];

const FOLLOW_MAIN_OPTION: FormOption = { labelKey: "api.schema.llmRouting.followMain", value: "" };

function isRouteProviderField(name: keyof ApiConfig): boolean {
  return LLM_ROUTED_FEATURES.some((feature) => name === routeField(feature, "provider"));
}

/**
 * Offer the same providers as the main LLM selector (built-in and plugin LLMs from the adapter catalog)
 * in every slot, keeping a saved provider that is no longer in the catalog selectable.
 */
export function bindRouteProviderOptions(
  groups: Array<FormGroupSchema<ApiConfig>>,
  providerOptions: ReadonlyArray<FormOption>,
  draft: ApiConfig,
): Array<FormGroupSchema<ApiConfig>> {
  return groups.map((group) => ({
    ...group,
    fields: group.fields.map((field) => {
      if (!isRouteProviderField(field.name)) {
        return field;
      }
      const current = String(draft[field.name] ?? "").trim();
      const known = !current || providerOptions.some((option) => option.value === current);
      return {
        ...field,
        options: [FOLLOW_MAIN_OPTION, ...providerOptions, ...(known ? [] : [{ label: current, value: current }])],
      };
    }),
  }));
}
