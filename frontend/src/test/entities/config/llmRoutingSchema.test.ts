import { describe, expect, it } from "vitest";

import { LLM_ROUTED_FEATURES, llmRoutingFormGroup } from "../../../entities/config/llmRoutingSchema";
import { apiConfigFormSchema, buildPayloadFromSchema } from "../../../entities/config/schema";
import defaults from "../../../shared/config/generatedConfigDefaults.json";
import { sampleConfig } from "../../../shared/platform/sampleData";

describe("per-feature LLM routing schema", () => {
  it("binds a provider and model field for every routed feature plus the Flex switch", () => {
    const names = llmRoutingFormGroup.fields.map((field) => field.name);

    expect(names[0]).toBe("llm_flex_mode");
    for (const feature of LLM_ROUTED_FEATURES) {
      expect(names).toContain(`llm_route_${feature}_provider`);
      expect(names).toContain(`llm_route_${feature}_model`);
      expect(defaults.apiConfig).toHaveProperty(`llm_route_${feature}_provider`, "");
      expect(defaults.apiConfig).toHaveProperty(`llm_route_${feature}_model`, "");
    }
    expect(defaults.apiConfig).toHaveProperty("llm_flex_mode", false);
  });

  it("offers a follow-main option first and saves the routes with the API config", () => {
    const provider = llmRoutingFormGroup.fields.find((field) => field.name === "llm_route_memory_provider");
    expect(provider?.options?.[0]).toEqual({ labelKey: "api.schema.llmRouting.followMain", value: "" });
    expect(provider?.options?.some((option) => option.value === "ChatGPT")).toBe(true);

    const payload = buildPayloadFromSchema(apiConfigFormSchema, {
      ...sampleConfig.api_config,
      llm_flex_mode: true,
      llm_route_memory_model: "gpt-5-mini",
      llm_route_memory_provider: "ChatGPT",
    });
    expect(payload).toMatchObject({
      llm_flex_mode: true,
      llm_route_memory_model: "gpt-5-mini",
      llm_route_memory_provider: "ChatGPT",
    });
  });
});
