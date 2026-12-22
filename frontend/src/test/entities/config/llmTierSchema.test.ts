// @vitest-environment node
import { describe, expect, it } from "vitest";

import { LLM_ROUTED_FEATURES } from "../../../entities/config/llmRoutingSchema";
import {
  buildSecondaryModelsFromTierPlan,
  defaultTierAssignment,
  EMPTY_TIER_SLOT,
  LLM_MODEL_TIERS,
  LLM_TIER_IDS,
  LLM_TIER_LABELS,
  placeKeptModel,
  readLlmTierPlan,
  tierFeatures,
  tierFollowsMain,
  type LlmTierPlan,
} from "../../../entities/config/llmTierSchema";
import type { ApiConfig } from "../../../entities/config/types";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { sampleConfig } from "../../../shared/platform/sampleData";

function entry(patch: Partial<LlmSecondaryModel>): LlmSecondaryModel {
  return {
    api_key: "",
    base_url: "",
    features: [],
    flex: false,
    flex_standard_fallback: false,
    id: "",
    model: "",
    name: "",
    provider: "",
    ...patch,
  };
}

function draftWith(models: LlmSecondaryModel[], patch: Partial<ApiConfig> = {}): ApiConfig {
  return {
    ...sampleConfig.api_config,
    llm_main_flex: false,
    llm_provider: "Gemini",
    llm_secondary_models: models,
    ...patch,
  };
}

/** What the window shows after its plan was saved and it is opened again. */
function reopen(plan: LlmTierPlan): LlmTierPlan {
  return readLlmTierPlan(draftWith(buildSecondaryModelsFromTierPlan(plan)));
}

const DEFAULT_ASSIGNMENT = {
  agent_main: "tier_strong",
  agent_quick: "tier_fast",
  compact: "tier_save",
  memory: "tier_save",
  perception: "tier_fast",
  permission_check: "tier_fast",
  proactive: "tier_save",
  stage_cues: "tier_fast",
};

describe("llmTierSchema", () => {
  it("offers main and the three model tiers, each with a label and fixed names and ids", () => {
    expect(LLM_TIER_IDS).toEqual(["main", "tier_save", "tier_fast", "tier_strong"]);
    expect(Object.keys(LLM_TIER_LABELS).sort()).toEqual([...LLM_TIER_IDS].sort());
    expect(LLM_MODEL_TIERS.map((tier) => tier.name)).toEqual(["省", "快", "强"]);
  });

  it("assigns every feature to its default tier when nothing was configured", () => {
    const plan = readLlmTierPlan(draftWith([]));
    expect(plan.tierOf).toEqual(DEFAULT_ASSIGNMENT);
    expect(defaultTierAssignment()).toEqual(DEFAULT_ASSIGNMENT);
    expect(Object.keys(plan.tierOf).sort()).toEqual(LLM_ROUTED_FEATURES.map((feature) => feature.id).sort());
    expect(LLM_TIER_IDS.every((tier) => tierFollowsMain(plan, tier))).toBe(true);
    expect(plan.kept).toEqual([]);
    expect(reopen(plan)).toEqual(plan);
  });

  it("saves all three tiers with fixed ids and names, and reopens with the same result", () => {
    const plan = readLlmTierPlan(draftWith([]));
    plan.slots.tier_save = { ...EMPTY_TIER_SLOT, flex: true, flexStandardFallback: true };
    plan.slots.tier_strong = {
      ...EMPTY_TIER_SLOT,
      apiKey: "own-key",
      baseUrl: "https://example.com/v1",
      model: "gpt-5",
      provider: "ChatGPT",
    };
    plan.tierOf.perception = "main";
    plan.tierOf.memory = "tier_strong";
    plan.tierOf.stage_cues = "main";

    const saved = buildSecondaryModelsFromTierPlan(plan);
    expect(saved).toEqual([
      entry({
        features: ["compact", "proactive"],
        flex: true,
        flex_standard_fallback: true,
        id: "tier_save",
        name: "省",
      }),
      entry({ features: ["agent_quick", "permission_check"], id: "tier_fast", name: "快" }),
      entry({
        api_key: "own-key",
        base_url: "https://example.com/v1",
        features: ["memory", "agent_main"],
        id: "tier_strong",
        model: "gpt-5",
        name: "强",
        provider: "ChatGPT",
      }),
    ]);
    // Features left on main are listed by no tier and stay on main.
    expect(reopen(plan)).toEqual(plan);
    expect(tierFeatures(reopen(plan), "main")).toEqual(["perception", "stage_cues"]);
  });

  it("remembers features moved to a tier that has no model yet", () => {
    const plan = readLlmTierPlan(draftWith([]));
    plan.tierOf.memory = "tier_strong";
    expect(tierFollowsMain(reopen(plan), "tier_strong")).toBe(true);
    expect(reopen(plan).tierOf.memory).toBe("tier_strong");
  });

  it("takes models the user named after a tier as that tier", () => {
    const plan = readLlmTierPlan(
      draftWith([
        entry({ features: ["memory", "perception"], id: "route-1", model: "cheap", name: "省", provider: "Deepseek" }),
        entry({ features: ["agent_main"], id: "route-2", model: "big", name: " 强 ", provider: "ChatGPT" }),
        entry({ features: ["agent_quick"], id: "route-3", model: "haiku", name: "轻", provider: "Claude" }),
      ]),
    );
    expect(plan.slots.tier_save).toMatchObject({ model: "cheap", provider: "Deepseek" });
    expect(plan.slots.tier_strong).toMatchObject({ model: "big", provider: "ChatGPT" });
    // The former light model is the only one for the fast tier's features, so it becomes the fast tier.
    expect(plan.slots.tier_fast).toMatchObject({ model: "haiku", provider: "Claude" });
    expect(plan.tierOf).toEqual({
      ...DEFAULT_ASSIGNMENT,
      compact: "main",
      perception: "tier_save",
      permission_check: "main",
      proactive: "main",
      stage_cues: "main",
    });
    expect(plan.kept).toEqual([]);
  });

  it("prefers the tier id over another model carrying the tier's name", () => {
    const plan = readLlmTierPlan(
      draftWith([
        entry({ id: "route-1", model: "other", name: "快", provider: "Deepseek" }),
        entry({ features: ["stage_cues"], id: "tier_fast", model: "flash", name: "renamed", provider: "Gemini" }),
      ]),
    );
    expect(plan.slots.tier_fast.model).toBe("flash");
    expect(plan.kept).toEqual([{ name: "快", slot: expect.objectContaining({ model: "other" }), usedBy: [] }]);
    expect(reopen(plan)).toEqual(plan);
  });

  it("turns per-feature models into tiers and keeps the one that has no tier of its own", () => {
    const plan = readLlmTierPlan(
      draftWith([
        entry({
          features: ["memory", "compact", "proactive"],
          flex: true,
          flex_standard_fallback: true,
          id: "route-1",
        }),
        entry({ features: ["perception", "stage_cues"], id: "route-2", model: "flash-lite", provider: "Gemini" }),
        entry({ features: ["agent_main"], id: "route-3", model: "neon", provider: "Gemini" }),
        entry({ api_key: "own", features: ["agent_quick"], id: "route-4", model: "flash", provider: "Gemini" }),
      ]),
    );
    expect(plan.tierOf).toEqual({ ...DEFAULT_ASSIGNMENT, permission_check: "main" });
    expect(plan.slots).toEqual({
      tier_fast: { ...EMPTY_TIER_SLOT, model: "flash-lite", provider: "Gemini" },
      tier_save: { ...EMPTY_TIER_SLOT, flex: true, flexStandardFallback: true },
      tier_strong: { ...EMPTY_TIER_SLOT, model: "neon", provider: "Gemini" },
    });
    const displaced = { ...EMPTY_TIER_SLOT, apiKey: "own", model: "flash", provider: "Gemini" };
    expect(plan.kept).toEqual([{ name: "", slot: displaced, usedBy: ["agent_quick"] }]);

    // Saved without features, so it is never called, and still there when the window opens again.
    expect(buildSecondaryModelsFromTierPlan(plan).slice(3)).toEqual([
      entry({ api_key: "own", id: "kept-1", model: "flash", provider: "Gemini" }),
    ]);
    expect(reopen(plan)).toEqual({ ...plan, kept: [{ name: "", slot: displaced, usedBy: [] }] });
  });

  it("keeps features on the model they had when one model served several tiers", () => {
    const everything = entry({ features: ["memory", "perception", "agent_main"], id: "route-1", provider: "ChatGPT" });
    const plan = readLlmTierPlan(draftWith([everything]));
    expect(LLM_MODEL_TIERS.map((tier) => plan.slots[tier.id].provider)).toEqual(["ChatGPT", "ChatGPT", "ChatGPT"]);
    expect(plan.tierOf).toMatchObject({ agent_main: "tier_strong", memory: "tier_save", perception: "tier_fast" });
    // These used the main chat model and still do, although their default tiers now have a model.
    expect(tierFeatures(plan, "main")).toEqual([
      "compact",
      "proactive",
      "stage_cues",
      "agent_quick",
      "permission_check",
    ]);
    expect(plan.kept).toEqual([]);
  });

  it("keeps Flex off for features that were kept off the main chat's Flex", () => {
    const flexOff = [entry({ features: ["memory", "compact", "proactive"], id: "route-1" })];
    const plan = readLlmTierPlan(draftWith(flexOff, { llm_main_flex: true }));
    expect(plan.slots.tier_save).toEqual({ ...EMPTY_TIER_SLOT, provider: "Gemini" });
    expect(tierFeatures(plan, "tier_save")).toEqual(["memory", "compact", "proactive"]);
    // Without main Flex the same entry changed nothing, and the tier stays empty.
    expect(readLlmTierPlan(draftWith(flexOff)).slots.tier_save).toEqual(EMPTY_TIER_SLOT);
  });

  it("keeps a model saved without a provider, key included, although it was never called", () => {
    const unused = entry({ api_key: "own", features: ["memory"], id: "route-1", model: "cheap" });
    for (const llm_main_flex of [false, true]) {
      const plan = readLlmTierPlan(draftWith([unused], { llm_main_flex }));
      expect(plan.tierOf).toEqual(DEFAULT_ASSIGNMENT);
      expect(plan.slots.tier_save).toEqual(EMPTY_TIER_SLOT);
      expect(plan.kept).toEqual([
        { name: "", slot: { ...EMPTY_TIER_SLOT, apiKey: "own", model: "cheap" }, usedBy: [] },
      ]);
      expect(reopen(plan)).toEqual(plan);
    }
  });

  it("swaps a kept model with the one on the tier, so neither is lost", () => {
    const fast = { ...EMPTY_TIER_SLOT, model: "flash-lite", provider: "Gemini" };
    const other = { ...EMPTY_TIER_SLOT, apiKey: "own", model: "flash", provider: "Gemini" };
    const plan = readLlmTierPlan(draftWith([]));
    plan.slots.tier_fast = fast;
    plan.kept = [{ name: "", slot: other, usedBy: ["agent_quick"] }];

    const swapped = placeKeptModel(plan, 0, "tier_fast");
    expect(swapped.slots.tier_fast).toEqual(other);
    expect(swapped.kept).toEqual([{ name: "", slot: fast, usedBy: [] }]);
    // On an empty tier there is nothing to keep in its place.
    const placed = placeKeptModel(plan, 0, "tier_strong");
    expect(placed.slots.tier_strong).toEqual(other);
    expect(placed.kept).toEqual([]);
    expect(plan.slots.tier_fast).toEqual(fast);
  });
});
