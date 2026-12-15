import { LLM_TIER_DEFAULTS } from "../../shared/config/configDefaults";
import type { LlmSecondaryModel } from "../../shared/config/generatedConfigTypes";
import type { MessageKey } from "../../shared/i18n/messages";
import {
  featureInheritsMainFlex,
  LLM_ROUTED_FEATURES,
  secondaryModelsOf,
  type LlmRoutedFeature,
} from "./llmRoutingSchema";
import type { ApiConfig } from "./types";

/** A tier with a model of its own. Saved as the secondary model with this id. */
export type LlmModelTier = "tier_save" | "tier_fast" | "tier_strong";
/** Where a feature runs: the main chat model, or one of the model tiers. */
export type LlmTierId = "main" | LlmModelTier;

export const LLM_MODEL_TIERS = LLM_TIER_DEFAULTS as ReadonlyArray<{
  features: LlmRoutedFeature[];
  id: LlmModelTier;
  name: string;
}>;

export const LLM_TIER_IDS: readonly LlmTierId[] = ["main", ...LLM_MODEL_TIERS.map((tier) => tier.id)];

export const LLM_TIER_LABELS: Record<LlmTierId, { description: MessageKey; title: MessageKey }> = {
  main: { description: "api.schema.llmRouting.tierMainDesc", title: "api.schema.llmRouting.tierMain" },
  tier_fast: { description: "api.schema.llmRouting.tierFastDesc", title: "api.schema.llmRouting.tierFast" },
  tier_save: { description: "api.schema.llmRouting.tierSaveDesc", title: "api.schema.llmRouting.tierSave" },
  tier_strong: { description: "api.schema.llmRouting.tierStrongDesc", title: "api.schema.llmRouting.tierStrong" },
};

/** The model of one tier. An empty `provider` uses the main chat model. */
export interface LlmTierSlot {
  apiKey: string;
  baseUrl: string;
  flex: boolean;
  flexStandardFallback: boolean;
  model: string;
  provider: string;
}

/** A saved model no tier uses: kept so its provider, model and key are not lost. */
export interface KeptLlmModel {
  name: string;
  slot: LlmTierSlot;
  /** Features it served before it was replaced by a tier; empty once saved. */
  usedBy: LlmRoutedFeature[];
}

export interface LlmTierPlan {
  kept: KeptLlmModel[];
  slots: Record<LlmModelTier, LlmTierSlot>;
  tierOf: Record<LlmRoutedFeature, LlmTierId>;
}

export const EMPTY_TIER_SLOT: Readonly<LlmTierSlot> = {
  apiKey: "",
  baseUrl: "",
  flex: false,
  flexStandardFallback: false,
  model: "",
  provider: "",
};

export function defaultTierAssignment(): Record<LlmRoutedFeature, LlmTierId> {
  return Object.fromEntries(
    LLM_MODEL_TIERS.flatMap((tier) => tier.features.map((feature) => [feature, tier.id])),
  ) as Record<LlmRoutedFeature, LlmTierId>;
}

export function tierFeatures(plan: LlmTierPlan, tier: LlmTierId): LlmRoutedFeature[] {
  return LLM_ROUTED_FEATURES.map((feature) => feature.id).filter((feature) => plan.tierOf[feature] === tier);
}

/** No model is chosen for this tier, so its features run on the main chat model. */
export function tierFollowsMain(plan: LlmTierPlan, tier: LlmTierId): boolean {
  return tier === "main" || !plan.slots[tier].provider;
}

function slotOf(entry: LlmSecondaryModel): LlmTierSlot {
  const flex = entry.flex === true;
  return {
    apiKey: String(entry.api_key ?? "").trim(),
    baseUrl: String(entry.base_url ?? "").trim(),
    flex,
    flexStandardFallback: flex && entry.flex_standard_fallback === true,
    model: String(entry.model ?? "").trim(),
    provider: String(entry.provider ?? "").trim(),
  };
}

function sameSlot(a: LlmTierSlot | undefined, b: LlmTierSlot): boolean {
  return (
    a !== undefined &&
    (Object.keys(EMPTY_TIER_SLOT) as Array<keyof LlmTierSlot>).every((field) => a[field] === b[field])
  );
}

function carriesSettings(slot: LlmTierSlot): boolean {
  return !sameSlot(slot, EMPTY_TIER_SLOT);
}

/** The model saved for `tier`: by id, else one the user named after the tier. */
function findTierEntry(entries: readonly LlmSecondaryModel[], tier: (typeof LLM_MODEL_TIERS)[number]) {
  return (
    entries.find((entry) => entry.id === tier.id) ??
    entries.find((entry) => String(entry.name ?? "").trim() === tier.name && !isTierId(entry.id))
  );
}

function isTierId(id: string): boolean {
  return LLM_MODEL_TIERS.some((tier) => tier.id === id);
}

/**
 * Reads the saved secondary models as tiers.
 *
 * Saved tiers are taken as they are. Models from before the tiers (one per feature) fill the tiers
 * nobody configured: each takes the model serving most of its default features. A feature whose model
 * did not become a tier joins its default tier, and that model is kept aside in `kept`. A feature no
 * model served stays on the main chat model when its default tier got a model, so it does not change.
 */
export function readLlmTierPlan(draft: ApiConfig): LlmTierPlan {
  const homeOf = defaultTierAssignment();
  const entries = secondaryModelsOf(draft);
  const slots = new Map<LlmModelTier, LlmTierSlot>();
  const tierOf = new Map<LlmRoutedFeature, LlmTierId>();
  const tierEntries = new Set<LlmSecondaryModel>();

  const claim = (entry: LlmSecondaryModel, tier: LlmModelTier, slot: LlmTierSlot) => {
    tierEntries.add(entry);
    slots.set(tier, slot);
    featuresOf(entry).forEach((feature) => tierOf.set(feature, tier));
  };
  for (const tier of LLM_MODEL_TIERS) {
    const entry = findTierEntry(entries, tier);
    if (entry) {
      claim(entry, tier.id, entry.id === tier.id ? slotOf(entry) : legacySlotOf(entry, draft));
    }
  }

  const legacy = entries
    .filter((entry) => !tierEntries.has(entry))
    .map((entry) => {
      const slot = legacySlotOf(entry, draft);
      // Without a provider or Flex the backend runs these features on the main chat model.
      return { entry, features: slot.provider || slot.flex ? featuresOf(entry) : [], slot };
    });
  for (const tier of LLM_MODEL_TIERS) {
    if (slots.has(tier.id)) {
      continue;
    }
    const share = (features: LlmRoutedFeature[]) => features.filter((feature) => homeOf[feature] === tier.id).length;
    const most = Math.max(0, ...legacy.map((item) => share(item.features)));
    const source = most > 0 ? legacy.find((item) => share(item.features) === most) : undefined;
    if (source) {
      slots.set(tier.id, { ...source.slot });
    }
  }

  const kept: KeptLlmModel[] = [];
  for (const { entry, features, slot } of legacy) {
    const matching = LLM_MODEL_TIERS.filter((tier) => sameSlot(slots.get(tier.id), slot)).map((tier) => tier.id);
    for (const feature of features) {
      const home = homeOf[feature];
      const unmatched = slot.provider ? home : "main";
      tierOf.set(feature, matching.find((tier) => tier === home) ?? matching[0] ?? unmatched);
    }
    if (!matching.length && carriesSettings(slot)) {
      kept.push({ name: String(entry.name ?? "").trim(), slot, usedBy: features });
    }
  }

  const assignment = { ...homeOf };
  for (const { id } of LLM_ROUTED_FEATURES) {
    const home = homeOf[id];
    assignment[id] = tierOf.get(id) ?? (home !== "main" && slots.has(home) ? "main" : home);
  }
  return {
    kept,
    slots: Object.fromEntries(
      LLM_MODEL_TIERS.map((tier) => [tier.id, slots.get(tier.id) ?? { ...EMPTY_TIER_SLOT }]),
    ) as Record<LlmModelTier, LlmTierSlot>,
    tierOf: assignment,
  };
}

function featuresOf(entry: LlmSecondaryModel): LlmRoutedFeature[] {
  return LLM_ROUTED_FEATURES.map((feature) => feature.id).filter((id) => (entry.features ?? []).includes(id));
}

/**
 * "Main chat model, Flex off" was a setting of its own before the tiers. A tier without a provider
 * follows the main chat's Flex instead, so name the main provider to keep Flex off.
 */
function legacySlotOf(entry: LlmSecondaryModel, draft: ApiConfig): LlmTierSlot {
  const slot = slotOf(entry);
  const keepsFlexOff =
    !carriesSettings(slot) && draft.llm_main_flex === true && featuresOf(entry).some(featureInheritsMainFlex);
  return keepsFlexOff ? { ...EMPTY_TIER_SLOT, provider: String(draft.llm_provider ?? "").trim() } : slot;
}

/** The secondary models to save: every tier with its features, then the kept models, which serve none. */
export function buildSecondaryModelsFromTierPlan(plan: LlmTierPlan): LlmSecondaryModel[] {
  const entryOf = (id: string, name: string, slot: LlmTierSlot, features: LlmRoutedFeature[]): LlmSecondaryModel => ({
    api_key: slot.apiKey.trim(),
    base_url: slot.baseUrl.trim(),
    features,
    flex: slot.flex,
    flex_standard_fallback: slot.flex && slot.flexStandardFallback,
    id,
    model: slot.model.trim(),
    name,
    provider: slot.provider.trim(),
  });
  const unused = plan.kept.filter((item) => !LLM_MODEL_TIERS.some((tier) => sameSlot(plan.slots[tier.id], item.slot)));
  return [
    ...LLM_MODEL_TIERS.map((tier) => entryOf(tier.id, tier.name, plan.slots[tier.id], tierFeatures(plan, tier.id))),
    ...unused.map((item, index) => entryOf(`kept-${index + 1}`, item.name, item.slot, [])),
  ];
}

/** Puts a kept model on `tier`; the model it replaces, if any, is kept in its place. */
export function placeKeptModel(plan: LlmTierPlan, keptIndex: number, tier: LlmModelTier): LlmTierPlan {
  const replaced = plan.slots[tier];
  return {
    ...plan,
    kept: plan.kept.flatMap((item, index) => {
      if (index !== keptIndex) {
        return [item];
      }
      return carriesSettings(replaced) ? [{ name: "", slot: replaced, usedBy: [] }] : [];
    }),
    slots: { ...plan.slots, [tier]: { ...plan.kept[keptIndex].slot } },
  };
}
