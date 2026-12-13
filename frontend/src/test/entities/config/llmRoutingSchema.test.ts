// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  featureOwner,
  LLM_ROUTED_FEATURES,
  LLM_ROUTING_GROUP_IDS,
  llmRoutingFormGroups,
  newSecondaryModel,
  secondaryModelEffectiveProvider,
  secondaryModelsOf,
  toggleSecondaryModelFeature,
} from "../../../entities/config/llmRoutingSchema";
import { apiConfigFormSchema, buildPayloadFromSchema } from "../../../entities/config/schema";
import type { ApiConfig } from "../../../entities/config/types";
import defaults from "../../../shared/config/generatedConfigDefaults.json";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { llmProviderSupportsFlexFromSpec } from "../../../shared/config/providerSpecs";
import { sampleConfig } from "../../../shared/platform/sampleData";

function model(overrides: Partial<LlmSecondaryModel>): LlmSecondaryModel {
  return { ...newSecondaryModel([], ""), ...overrides };
}

describe("main chat Flex follows the provider spec", () => {
  const draft = { ...sampleConfig.api_config } as ApiConfig;
  const [flex, fallback] = llmRoutingFormGroups[0].fields;

  it("enables Flex only where the spec supports it, with a reason elsewhere", () => {
    expect(flex.name).toBe("llm_main_flex");
    expect(flex.disabledReasonKey).toBe("api.schema.llmRouting.flexUnsupported");
    for (const provider of ["ChatGPT", "Gemini", "OpenRouter"]) {
      expect(llmProviderSupportsFlexFromSpec(provider)).toBe(true);
      expect(flex.disabledWhen?.({ ...draft, llm_provider: provider })).toBe(false);
    }
    for (const provider of ["Deepseek", "Claude", "Groq", "my-plugin-llm"]) {
      expect(flex.disabledWhen?.({ ...draft, llm_provider: provider })).toBe(true);
    }
  });

  it("offers the standard-price fallback only while Flex is on and supported", () => {
    expect(fallback.name).toBe("llm_main_flex_standard_fallback");
    expect(fallback.visibleWhen?.({ ...draft, llm_main_flex: false, llm_provider: "ChatGPT" })).toBe(false);
    expect(fallback.visibleWhen?.({ ...draft, llm_main_flex: true, llm_provider: "ChatGPT" })).toBe(true);
    expect(fallback.visibleWhen?.({ ...draft, llm_main_flex: true, llm_provider: "Deepseek" })).toBe(false);
  });
});

describe("secondary models", () => {
  it("are one saved list, empty by default", () => {
    expect(llmRoutingFormGroups.map((group) => group.id)).toEqual([...LLM_ROUTING_GROUP_IDS]);
    expect(defaults.apiConfig).toHaveProperty("llm_secondary_models", []);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex", false);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex_standard_fallback", false);

    const models = [model({ api_key: "k", features: ["memory", "compact"], name: "cheap", provider: "ChatGPT" })];
    const draft = { ...sampleConfig.api_config, llm_main_flex: true, llm_secondary_models: models } as ApiConfig;
    expect(buildPayloadFromSchema(apiConfigFormSchema, draft)).toMatchObject({
      llm_main_flex: true,
      llm_secondary_models: models,
    });
    expect(secondaryModelsOf({ ...draft, llm_secondary_models: undefined } as unknown as ApiConfig)).toEqual([]);
  });

  it("lists the same features as the backend registry", () => {
    const source = readFileSync("../config/models/llm_routing.py", "utf8");
    const backendIds = [...source.matchAll(/LlmFeatureSpec\(\s*"([a-z_]+)"/g)].map((match) => match[1]);
    expect(backendIds.length).toBeGreaterThan(0);
    expect(LLM_ROUTED_FEATURES.map((feature) => feature.id)).toEqual(backendIds);
  });

  it("gives a feature to one model only", () => {
    const models = [model({ features: ["memory"], id: "a", name: "a" }), model({ id: "b", name: "b" })];

    expect(featureOwner(models, "memory", 1)?.id).toBe("a");
    expect(featureOwner(models, "memory", 0)).toBeUndefined();
    // Already served by "a": ticking it on "b" changes nothing.
    expect(toggleSecondaryModelFeature(models, 1, "memory", true)).toEqual(models);

    const ticked = toggleSecondaryModelFeature(models, 1, "compact", true);
    expect(ticked[1].features).toEqual(["compact"]);
    const released = toggleSecondaryModelFeature(ticked, 0, "memory", false);
    expect(released[0].features).toEqual([]);
    expect(toggleSecondaryModelFeature(released, 1, "memory", true)[1].features).toEqual(["compact", "memory"]);
  });

  it("creates models with unique ids and reuses the main provider when none is set", () => {
    const first = newSecondaryModel([], "one");
    const second = newSecondaryModel([first, model({ id: "secondary-3" })], "two");
    expect(first.id).toBe("secondary-1");
    expect(second.id).not.toBe(first.id);
    expect(second.id).not.toBe("secondary-3");
    expect(first.features).toEqual([]);

    const draft = { ...sampleConfig.api_config, llm_provider: "Gemini" } as ApiConfig;
    expect(secondaryModelEffectiveProvider(draft, first)).toBe("Gemini");
    expect(secondaryModelEffectiveProvider(draft, model({ provider: "ChatGPT" }))).toBe("ChatGPT");
  });
});
