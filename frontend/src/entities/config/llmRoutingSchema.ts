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
    {
      descriptionKey: "api.schema.llmRouting.flexDesc",
      labelKey: "api.schema.llmRouting.flex",
      name: routeField(feature, "flex"),
      type: "checkbox",
    },
    {
      descriptionKey: "api.schema.llmRouting.flexStandardFallbackDesc",
      labelKey: "api.schema.llmRouting.flexStandardFallback",
      name: routeField(feature, "flex_standard_fallback"),
      type: "checkbox",
      visibleWhen: (draft) => draft[routeField(feature, "flex")] === true,
    },
  ];
}

export const llmRoutingFormGroups: Array<FormGroupSchema<ApiConfig>> = [
  {
    columns: 1,
    descriptionKey: "api.schema.llmRouting.description",
    fields: [
      {
        descriptionKey: "api.schema.llmRouting.mainFlexDesc",
        labelKey: "api.schema.llmRouting.mainFlex",
        name: "llm_main_flex",
        type: "checkbox",
      },
      {
        descriptionKey: "api.schema.llmRouting.flexStandardFallbackDesc",
        labelKey: "api.schema.llmRouting.flexStandardFallback",
        name: "llm_main_flex_standard_fallback",
        type: "checkbox",
        visibleWhen: (draft) => draft.llm_main_flex === true,
      },
    ],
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
