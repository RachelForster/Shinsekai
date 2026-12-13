import { describe, expect, it } from "vitest";

import {
  bindRouteProviderOptions,
  LLM_ROUTED_FEATURES,
  LLM_ROUTING_GROUP_IDS,
  llmRoutingFormGroups,
  routeEffectiveProvider,
} from "../../../entities/config/llmRoutingSchema";
import { llmProviderSupportsFlexFromSpec } from "../../../shared/config/providerSpecs";
import type { ApiConfig } from "../../../entities/config/types";
import {
  apiConfigFormSchema,
  buildPayloadFromSchema,
  validatePayloadFromSchema,
} from "../../../entities/config/schema";
import defaults from "../../../shared/config/generatedConfigDefaults.json";
import { sampleConfig } from "../../../shared/platform/sampleData";

const SLOT_SUFFIXES = ["provider", "base_url", "api_key", "model", "flex", "flex_standard_fallback"] as const;

function groupOf(feature: string) {
  const group = llmRoutingFormGroups.find((candidate) => candidate.id === `llm-route-${feature}`);
  if (!group) throw new Error(`missing group for ${feature}`);
  return group;
}

describe("Flex availability follows the provider spec", () => {
  const draft = { ...sampleConfig.api_config } as ApiConfig;
  const field = (groupIndex: number, name: string) =>
    llmRoutingFormGroups[groupIndex].fields.find((candidate) => candidate.name === name);

  it("enables Flex only where the spec supports it, with a reason elsewhere", () => {
    const flex = groupOf("memory").fields.find((candidate) => candidate.name === "llm_route_memory_flex");
    expect(flex?.disabledReasonKey).toBe("api.schema.llmRouting.flexUnsupported");
    for (const provider of ["ChatGPT", "Gemini", "OpenRouter"]) {
      expect(llmProviderSupportsFlexFromSpec(provider)).toBe(true);
      expect(flex?.disabledWhen?.({ ...draft, llm_route_memory_provider: provider })).toBe(false);
    }
    for (const provider of ["Deepseek", "Claude", "Groq", "my-plugin-llm"]) {
      expect(flex?.disabledWhen?.({ ...draft, llm_route_memory_provider: provider })).toBe(true);
    }
  });

  it("judges a slot that follows the main chat by the main provider", () => {
    const flex = groupOf("compact").fields.find((candidate) => candidate.name === "llm_route_compact_flex");
    const followMain = { ...draft, llm_route_compact_provider: "" };
    expect(routeEffectiveProvider({ ...followMain, llm_provider: "Gemini" }, "compact")).toBe("Gemini");
    expect(flex?.disabledWhen?.({ ...followMain, llm_provider: "Gemini" })).toBe(false);
    expect(flex?.disabledWhen?.({ ...followMain, llm_provider: "Deepseek" })).toBe(true);
    const mainFlex = field(0, "llm_main_flex");
    expect(mainFlex?.disabledWhen?.({ ...draft, llm_provider: "Deepseek" })).toBe(true);
    const fallback = field(0, "llm_main_flex_standard_fallback");
    expect(fallback?.visibleWhen?.({ ...draft, llm_main_flex: true, llm_provider: "Deepseek" })).toBe(false);
    expect(fallback?.visibleWhen?.({ ...draft, llm_main_flex: true, llm_provider: "Gemini" })).toBe(true);
  });
});

describe("per-feature LLM slot schema", () => {
  it("gives the main chat and every feature slot its own Flex switch and credentials", () => {
    expect(llmRoutingFormGroups.map((group) => group.id)).toEqual([...LLM_ROUTING_GROUP_IDS]);
    expect(llmRoutingFormGroups[0].fields.map((field) => field.name)).toEqual([
      "llm_main_flex",
      "llm_main_flex_standard_fallback",
    ]);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex", false);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex_standard_fallback", false);
    for (const feature of LLM_ROUTED_FEATURES) {
      const names = groupOf(feature).fields.map((field) => field.name);
      for (const suffix of SLOT_SUFFIXES) {
        expect(names).toContain(`llm_route_${feature}_${suffix}`);
        expect(defaults.apiConfig).toHaveProperty(`llm_route_${feature}_${suffix}`);
      }
    }
  });

  it("shows the slot credentials only after a provider other than the main chat is chosen", () => {
    const fields = groupOf("memory").fields;
    const provider = fields.find((field) => field.name === "llm_route_memory_provider");
    expect(provider?.options?.[0]).toEqual({ labelKey: "api.schema.llmRouting.followMain", value: "" });
    const apiKey = fields.find((field) => field.name === "llm_route_memory_api_key");
    expect(apiKey?.type).toBe("password");
    const draft = { ...sampleConfig.api_config } as ApiConfig;
    expect(apiKey?.visibleWhen?.({ ...draft, llm_route_memory_provider: "" })).toBe(false);
    expect(apiKey?.visibleWhen?.({ ...draft, llm_route_memory_provider: "ChatGPT" })).toBe(true);
    const flex = fields.find((field) => field.name === "llm_route_memory_flex");
    expect(flex?.visibleWhen).toBeUndefined();
    const fallback = fields.find((field) => field.name === "llm_route_memory_flex_standard_fallback");
    const onOpenAi = { ...draft, llm_provider: "ChatGPT" };
    expect(fallback?.visibleWhen?.({ ...onOpenAi, llm_route_memory_flex: false })).toBe(false);
    expect(fallback?.visibleWhen?.({ ...onOpenAi, llm_route_memory_flex: true })).toBe(true);
    expect(defaults.apiConfig).toHaveProperty("llm_route_memory_flex_standard_fallback", false);
  });

  it("saves the slots with the API config and validates the slot endpoint", () => {
    const draft = {
      ...sampleConfig.api_config,
      llm_main_flex: true,
      llm_route_memory_api_key: "slot-key",
      llm_route_memory_base_url: "not a url",
      llm_route_memory_flex: true,
      llm_route_memory_model: "gpt-5-mini",
      llm_route_memory_provider: "ChatGPT",
    } as ApiConfig;
    expect(buildPayloadFromSchema(apiConfigFormSchema, draft)).toMatchObject({
      llm_main_flex: true,
      llm_route_memory_api_key: "slot-key",
      llm_route_memory_flex: true,
      llm_route_memory_model: "gpt-5-mini",
      llm_route_memory_provider: "ChatGPT",
    });
    expect(validatePayloadFromSchema(apiConfigFormSchema, draft)).toHaveProperty("llm_route_memory_base_url");
    const following = { ...draft, llm_route_memory_provider: "" } as ApiConfig;
    expect(validatePayloadFromSchema(apiConfigFormSchema, following)).not.toHaveProperty("llm_route_memory_base_url");
  });

  it("offers the adapter catalog providers (incl. plugin LLMs) and keeps a saved unknown provider", () => {
    const catalog = [
      { label: "ChatGPT", value: "ChatGPT" },
      { label: "My plugin LLM", value: "my-plugin-llm" },
    ];
    const draft = {
      ...sampleConfig.api_config,
      llm_route_compact_provider: "retired-plugin",
      llm_route_memory_provider: "my-plugin-llm",
    } as ApiConfig;

    const groups = bindRouteProviderOptions(llmRoutingFormGroups, catalog, draft);
    const options = (feature: string) =>
      groups
        .flatMap((group) => group.fields)
        .find((field) => field.name === `llm_route_${feature}_provider`)
        ?.options?.map((option) => option.value);

    expect(options("memory")).toEqual(["", "ChatGPT", "my-plugin-llm"]);
    expect(options("compact")).toEqual(["", "ChatGPT", "my-plugin-llm", "retired-plugin"]);
  });
});
