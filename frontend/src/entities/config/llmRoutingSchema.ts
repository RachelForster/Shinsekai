import type { FormFieldSchema, FormGroupSchema } from "../../shared/form-schema";
import type { MessageKey } from "../../shared/i18n/messages";
import { llmProviderOptions } from "./providerOptions";
import type { ApiConfig } from "./types";

/** Mirrors `config/models/llm_routing.py` (`LlmFeatureId`); fields are `llm_route_<feature>_{provider,model}`. */
export const LLM_ROUTED_FEATURES = ["memory", "compact", "proactive", "perception"] as const;

export type LlmRoutedFeature = (typeof LLM_ROUTED_FEATURES)[number];

const FEATURE_LABEL_KEYS: Record<LlmRoutedFeature, { model: MessageKey; provider: MessageKey }> = {
  compact: { model: "api.schema.llmRouting.compactModel", provider: "api.schema.llmRouting.compactProvider" },
  memory: { model: "api.schema.llmRouting.memoryModel", provider: "api.schema.llmRouting.memoryProvider" },
  perception: {
    model: "api.schema.llmRouting.perceptionModel",
    provider: "api.schema.llmRouting.perceptionProvider",
  },
  proactive: { model: "api.schema.llmRouting.proactiveModel", provider: "api.schema.llmRouting.proactiveProvider" },
};

function featureFields(feature: LlmRoutedFeature): Array<FormFieldSchema<ApiConfig>> {
  const labels = FEATURE_LABEL_KEYS[feature];
  return [
    {
      labelKey: labels.provider,
      name: `llm_route_${feature}_provider`,
      options: [{ labelKey: "api.schema.llmRouting.followMain", value: "" }, ...llmProviderOptions],
      type: "select",
    },
    {
      labelKey: labels.model,
      name: `llm_route_${feature}_model`,
      placeholderKey: "api.schema.llmRouting.modelPlaceholder",
      type: "text",
    },
  ];
}

export const llmRoutingFormGroup: FormGroupSchema<ApiConfig> = {
  columns: 2,
  descriptionKey: "api.schema.llmRouting.description",
  fields: [
    {
      descriptionKey: "api.schema.llmRouting.flexModeDesc",
      labelKey: "api.schema.llmRouting.flexMode",
      name: "llm_flex_mode",
      span: "full",
      type: "checkbox",
    },
    ...LLM_ROUTED_FEATURES.flatMap(featureFields),
  ],
  id: "llm-routing",
  titleKey: "api.schema.llmRouting.title",
};
