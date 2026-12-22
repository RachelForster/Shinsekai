// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  countActiveLlmRoutingOverrides,
  featureInheritsMainFlex,
  getConfiguredLlmProviders,
  isProviderConfigured,
  LLM_ROUTED_FEATURES,
  providerSavedModel,
  secondaryModelsOf,
  type LlmRoutedFeature,
} from "../../../entities/config/llmRoutingSchema";
import { apiConfigFormSchema } from "../../../entities/config/schema";
import type { ApiConfig } from "../../../entities/config/types";
import defaults from "../../../shared/config/generatedConfigDefaults.json";
import { sampleConfig } from "../../../shared/platform/sampleData";

describe("llmRoutingSchema", () => {
  const baseDraft = {
    ...sampleConfig.api_config,
    llm_api_key: { Deepseek: "ds-key", ChatGPT: "oa-key", Gemini: "" },
    llm_base_url: "https://api.deepseek.com/v1",
    llm_base_urls: { Deepseek: "https://api.deepseek.com/v1", Ollama: "http://127.0.0.1:11434/v1" },
    llm_main_flex: false,
    llm_main_flex_standard_fallback: false,
    llm_model: { Deepseek: "deepseek-chat", ChatGPT: "gpt-4o-mini" },
    llm_provider: "Deepseek",
    llm_secondary_models: [],
  } as ApiConfig;

  it("removes routing clutter from apiConfigFormSchema and keeps backend defaults", () => {
    expect(apiConfigFormSchema.some((g) => g.id === "llm-routing" || g.id === "llm-secondary-models")).toBe(false);
    expect(defaults.apiConfig).toHaveProperty("llm_secondary_models", []);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex", false);
    expect(defaults.apiConfig).toHaveProperty("llm_main_flex_standard_fallback", false);
    expect(secondaryModelsOf({ ...baseDraft, llm_secondary_models: undefined } as unknown as ApiConfig)).toEqual([]);
  });

  it("lists the same features as the backend registry", () => {
    const source = readFileSync("../config/models/llm_routing.py", "utf8");
    const backendIds = [...source.matchAll(/LlmFeatureSpec\(\s*"([a-z_]+)"/g)].map((match) => match[1]);
    expect(backendIds.length).toBeGreaterThan(0);
    expect(LLM_ROUTED_FEATURES.map((feature) => feature.id)).toEqual(backendIds);
  });

  it("detects configured providers with main first and skips unconfigured ones", () => {
    expect(isProviderConfigured(baseDraft, "Deepseek")).toBe(true);
    expect(isProviderConfigured(baseDraft, "ChatGPT")).toBe(true);
    expect(isProviderConfigured(baseDraft, "Ollama")).toBe(true);
    expect(isProviderConfigured(baseDraft, "Gemini")).toBe(false);

    const configured = getConfiguredLlmProviders(baseDraft, ["Deepseek", "ChatGPT", "Gemini", "Ollama"]);
    expect(configured.map((item) => item.provider)).toEqual(["Deepseek", "ChatGPT", "Ollama"]);
    expect(configured[0]).toMatchObject({ defaultModel: "deepseek-chat", isMain: true, supportsFlex: false });
    expect(configured[1]).toMatchObject({ defaultModel: "gpt-4o-mini", isMain: false, supportsFlex: true });
    expect(providerSavedModel(baseDraft, "Gemini")).toBe("gemini-2.5-flash");
  });

  it("keeps the features a waiting line or a task depends on off the main chat's Flex", () => {
    const source = readFileSync("../config/models/llm_routing.py", "utf8");
    const specs = [...source.matchAll(/LlmFeatureSpec\(\s*"([a-z_]+)"[^()]*\)/g)];
    for (const [spec, id] of specs) {
      expect(featureInheritsMainFlex(id as LlmRoutedFeature), id).toBe(!spec.includes("inherits_main_flex=False"));
    }
    expect(LLM_ROUTED_FEATURES.map((item) => item.id).filter((id) => !featureInheritsMainFlex(id))).toEqual([
      "stage_cues",
      "agent_main",
      "agent_quick",
      "permission_check",
    ]);
  });

  it("counts the features that run on a model or Flex switch of their own", () => {
    const entry = { api_key: "", base_url: "", flex: false, flex_standard_fallback: false, model: "", name: "" };
    const tiers = (fastProvider: string, saveFlex: boolean) => [
      { ...entry, features: ["memory", "compact"], flex: saveFlex, id: "tier_save", provider: "" },
      { ...entry, features: ["stage_cues"], id: "tier_fast", provider: fastProvider },
      { ...entry, features: [], id: "kept-1", provider: "Gemini" },
    ];
    expect(countActiveLlmRoutingOverrides(baseDraft)).toBe(0);
    expect(countActiveLlmRoutingOverrides({ ...baseDraft, llm_secondary_models: tiers("", false) })).toBe(0);
    expect(countActiveLlmRoutingOverrides({ ...baseDraft, llm_secondary_models: tiers("ChatGPT", false) })).toBe(1);
    const onChatGpt = { ...baseDraft, llm_main_flex: true, llm_provider: "ChatGPT" };
    expect(countActiveLlmRoutingOverrides({ ...onChatGpt, llm_secondary_models: tiers("Deepseek", true) })).toBe(4);
  });
});
