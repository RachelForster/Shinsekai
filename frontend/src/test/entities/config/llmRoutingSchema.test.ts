// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  applyProviderToAllFeatures,
  buildFeatureRouteMap,
  buildSecondaryModelsFromFeatureRoutes,
  countActiveLlmRoutingOverrides,
  featureInheritsMainFlex,
  getConfiguredLlmProviders,
  isProviderConfigured,
  LLM_ROUTED_FEATURES,
  providerSavedModel,
  secondaryModelsOf,
} from "../../../entities/config/llmRoutingSchema";
import { apiConfigFormSchema } from "../../../entities/config/schema";
import type { ApiConfig } from "../../../entities/config/types";
import defaults from "../../../shared/config/generatedConfigDefaults.json";
import { llmProviderSupportsFlexFromSpec } from "../../../shared/config/providerSpecs";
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

  it("builds grouped secondary models from feature routes and round-trips", () => {
    const routes = buildFeatureRouteMap(baseDraft);
    expect(buildSecondaryModelsFromFeatureRoutes(routes, "Deepseek", false, false)).toEqual([]);

    routes.memory = {
      apiKey: "",
      baseUrl: "",
      flex: true,
      flexStandardFallback: true,
      isCustomFlex: false,
      model: "gpt-5-nano",
      provider: "ChatGPT",
    };
    routes.compact = { ...routes.memory };
    routes.perception = {
      apiKey: "",
      baseUrl: "",
      flex: false,
      flexStandardFallback: false,
      isCustomFlex: false,
      model: "qwen2.5:7b",
      provider: "Ollama",
    };

    const built = buildSecondaryModelsFromFeatureRoutes(routes, "Deepseek", false, false);
    expect(built).toHaveLength(2);
    expect(built[0]).toMatchObject({
      features: ["memory", "compact"],
      flex: true,
      flex_standard_fallback: true,
      model: "gpt-5-nano",
      provider: "ChatGPT",
    });
    expect(built[1]).toMatchObject({
      features: ["perception"],
      flex: false,
      model: "qwen2.5:7b",
      provider: "Ollama",
    });

    const roundTripped = { ...baseDraft, llm_secondary_models: built };
    expect(countActiveLlmRoutingOverrides(roundTripped)).toBe(3);
    expect(buildFeatureRouteMap(roundTripped).compact).toMatchObject({
      flex: true,
      flexStandardFallback: true,
      model: "gpt-5-nano",
      provider: "ChatGPT",
    });
  });

  it("keeps main-follow Flex overrides and applies one provider to all features", () => {
    const mainChatGpt = { ...baseDraft, llm_main_flex: true, llm_provider: "ChatGPT" };
    const routes = buildFeatureRouteMap(mainChatGpt);
    expect(llmProviderSupportsFlexFromSpec("ChatGPT")).toBe(true);
    expect(routes.proactive.flex).toBe(true);

    // Override only proactive Flex off while still following main.
    routes.proactive = { ...routes.proactive, flex: false, isCustomFlex: true };
    const built = buildSecondaryModelsFromFeatureRoutes(routes, "ChatGPT", true, false);
    expect(built).toEqual([
      {
        api_key: "",
        base_url: "",
        features: ["proactive"],
        flex: false,
        flex_standard_fallback: false,
        id: "route-1",
        model: "",
        name: "",
        provider: "",
      },
    ]);
    expect(countActiveLlmRoutingOverrides({ ...mainChatGpt, llm_secondary_models: built })).toBe(2);

    const allGemini = applyProviderToAllFeatures(routes, "Gemini", "gemini-2.5-flash-lite", "ChatGPT", true, false);
    for (const feature of LLM_ROUTED_FEATURES) {
      expect(allGemini[feature.id].provider).toBe("Gemini");
      expect(allGemini[feature.id].model).toBe("gemini-2.5-flash-lite");
    }
  });

  it("preserves hand-authored secondary model names, credentials, and standby entries across Apply", () => {
    const customSecondary = [
      {
        api_key: "sk-custom-memory",
        base_url: "https://custom-proxy.example/v1",
        features: ["memory"],
        flex: false,
        flex_standard_fallback: false,
        id: "custom-mem",
        model: "gpt-4o-mini",
        name: "My Memory Slot",
        provider: "ChatGPT",
      },
      {
        api_key: "sk-standby",
        base_url: "https://standby.example/v1",
        features: [],
        flex: true,
        flex_standard_fallback: false,
        id: "standby-1",
        model: "gemini-2.5-flash-lite",
        name: "Standby Model",
        provider: "Gemini",
      },
    ];
    const draftWithCustom: ApiConfig = {
      ...baseDraft,
      llm_secondary_models: customSecondary,
    };

    // Unchanged round-trip keeps custom id, name, api_key, base_url, and standby entry intact.
    const routes = buildFeatureRouteMap(draftWithCustom);
    expect(routes.memory).toMatchObject({
      apiKey: "sk-custom-memory",
      baseUrl: "https://custom-proxy.example/v1",
      name: "My Memory Slot",
      provider: "ChatGPT",
      sourceId: "custom-mem",
    });
    const roundTripped = buildSecondaryModelsFromFeatureRoutes(
      routes,
      "Deepseek",
      false,
      false,
      draftWithCustom.llm_secondary_models,
    );
    expect(roundTripped).toEqual(customSecondary);

    // Same-provider batch apply keeps custom credentials & metadata instead of wiping them.
    const sameProviderBatch = applyProviderToAllFeatures(routes, "ChatGPT", "", "Deepseek", false, false);
    expect(sameProviderBatch.memory).toMatchObject({
      apiKey: "sk-custom-memory",
      baseUrl: "https://custom-proxy.example/v1",
      model: "gpt-4o-mini",
      name: "My Memory Slot",
      sourceId: "custom-mem",
    });

    // Switching memory to another provider keeps the superseded custom entry as standby (features: []).
    const switchedBatch = applyProviderToAllFeatures(routes, "Ollama", "qwen2.5:7b", "Deepseek", false, false);
    const afterSwitch = buildSecondaryModelsFromFeatureRoutes(
      switchedBatch,
      "Deepseek",
      false,
      false,
      draftWithCustom.llm_secondary_models,
    );
    expect(afterSwitch).toContainEqual({
      ...customSecondary[0],
      features: [],
    });
    expect(afterSwitch).toContainEqual(customSecondary[1]);
  });

  it("lists the task execution slots and keeps them off the main chat's Flex", () => {
    const ids = LLM_ROUTED_FEATURES.map((feature) => feature.id);
    expect(ids).toContain("agent_main");
    expect(ids).toContain("agent_quick");
    const mainChatGpt = {
      ...baseDraft,
      llm_main_flex: true,
      llm_main_flex_standard_fallback: true,
      llm_provider: "ChatGPT",
    };

    const routes = buildFeatureRouteMap(mainChatGpt);
    for (const id of ["agent_main", "agent_quick"] as const) {
      expect(featureInheritsMainFlex(id)).toBe(false);
      expect(routes[id]).toMatchObject({ flex: false, flexStandardFallback: false, isCustomFlex: false, provider: "" });
    }
    expect(buildSecondaryModelsFromFeatureRoutes(routes, "ChatGPT", true, true)).toEqual([]);

    routes.agent_main = { ...routes.agent_main, model: "gpt-5", provider: "ChatGPT" };
    routes.agent_quick = { ...routes.agent_quick, model: "gpt-5-nano", provider: "ChatGPT" };
    const built = buildSecondaryModelsFromFeatureRoutes(routes, "ChatGPT", true, true);
    expect(built).toEqual([
      expect.objectContaining({ features: ["agent_main"], flex: false, model: "gpt-5", provider: "ChatGPT" }),
      expect.objectContaining({ features: ["agent_quick"], flex: false, model: "gpt-5-nano", provider: "ChatGPT" }),
    ]);
    const reopened = buildFeatureRouteMap({ ...mainChatGpt, llm_secondary_models: built });
    expect(reopened.agent_main).toMatchObject({ model: "gpt-5", provider: "ChatGPT" });
    expect(reopened.agent_quick).toMatchObject({ model: "gpt-5-nano", provider: "ChatGPT" });
  });
});
