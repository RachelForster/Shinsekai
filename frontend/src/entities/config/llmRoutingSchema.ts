import { llmProviderSupportsFlexFromSpec } from "../../shared/config/providerSpecs";
import type { LlmSecondaryModel } from "../../shared/config/generatedConfigTypes";
import type { FormGroupSchema } from "../../shared/form-schema";
import type { MessageKey } from "../../shared/i18n/messages";
import type { ApiConfig } from "./types";

/**
 * AI features a secondary model can serve. Mirrors `LLM_FEATURES` in `config/models/llm_routing.py`:
 * to add one, add it there and add its entry here; the settings UI then offers one more checkbox.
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

/** Group ids rendered on the LLM settings panel (Python runtime only). */
export const LLM_ROUTING_GROUP_IDS: readonly string[] = ["llm-routing", "llm-secondary-models"];

export function secondaryModelsOf(draft: ApiConfig): LlmSecondaryModel[] {
  return Array.isArray(draft.llm_secondary_models) ? draft.llm_secondary_models : [];
}

/** The provider a secondary model actually calls: its own, or the main chat provider when it reuses main. */
export function secondaryModelEffectiveProvider(draft: ApiConfig, model: LlmSecondaryModel): string {
  return String(model.provider ?? "").trim() || String(draft.llm_provider ?? "");
}

/** The secondary model already serving `feature`, other than the one at `exceptIndex`. */
export function featureOwner(
  models: readonly LlmSecondaryModel[],
  feature: string,
  exceptIndex: number,
): LlmSecondaryModel | undefined {
  return models.find((model, index) => index !== exceptIndex && (model.features ?? []).includes(feature));
}

/** Tick or untick `feature` on the model at `index`; a feature another model serves stays with that model. */
export function toggleSecondaryModelFeature(
  models: readonly LlmSecondaryModel[],
  index: number,
  feature: string,
  checked: boolean,
): LlmSecondaryModel[] {
  if (checked && featureOwner(models, feature, index)) {
    return [...models];
  }
  return models.map((model, current) => {
    if (current !== index) {
      return model;
    }
    const rest = (model.features ?? []).filter((id) => id !== feature);
    return { ...model, features: checked ? [...rest, feature] : rest };
  });
}

export function newSecondaryModel(models: readonly LlmSecondaryModel[], name: string): LlmSecondaryModel {
  const taken = new Set(models.map((model) => model.id));
  let serial = models.length + 1;
  while (taken.has(`secondary-${serial}`)) {
    serial += 1;
  }
  return {
    api_key: "",
    base_url: "",
    features: [],
    flex: false,
    flex_standard_fallback: false,
    id: `secondary-${serial}`,
    model: "",
    name,
    provider: "",
  };
}

const mainFlexUnsupported = (draft: ApiConfig) => !llmProviderSupportsFlexFromSpec(String(draft.llm_provider ?? ""));

export const llmRoutingFormGroups: Array<FormGroupSchema<ApiConfig>> = [
  {
    columns: 1,
    descriptionKey: "api.schema.llmRouting.description",
    fields: [
      {
        descriptionKey: "api.schema.llmRouting.mainFlexDesc",
        disabledReasonKey: "api.schema.llmRouting.flexUnsupported",
        disabledWhen: mainFlexUnsupported,
        labelKey: "api.schema.llmRouting.mainFlex",
        name: "llm_main_flex",
        type: "checkbox",
      },
      {
        descriptionKey: "api.schema.llmRouting.flexStandardFallbackDesc",
        labelKey: "api.schema.llmRouting.flexStandardFallback",
        name: "llm_main_flex_standard_fallback",
        type: "checkbox",
        visibleWhen: (draft) => draft.llm_main_flex === true && !mainFlexUnsupported(draft),
      },
    ],
    id: "llm-routing",
    titleKey: "api.schema.llmRouting.title",
  },
  {
    columns: 1,
    descriptionKey: "api.schema.llmRouting.secondaryDescription",
    // Rendered by LlmSecondaryModelsEditor (see ApiLlmPanel); listed here so it is part of the saved payload.
    fields: [
      {
        labelKey: "api.schema.llmRouting.secondaryList",
        name: "llm_secondary_models",
        span: "full",
        type: "json",
      },
    ],
    id: "llm-secondary-models",
    titleKey: "api.schema.llmRouting.secondaryTitle",
  },
];
