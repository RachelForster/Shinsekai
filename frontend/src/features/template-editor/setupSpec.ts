import type {
  PluginConfigGroupSchema,
  PluginSessionBehaviorContribution,
  PluginSessionSetupMode,
  PluginSetupBlockId,
  PluginSetupCharacterConstraints,
  PluginSetupDefaults,
} from "../../shared/platform/types";
import type { TemplateSectionSlot } from "./templateContext";

export interface ResolvedSetupBlock {
  blockId: PluginSetupBlockId;
  order: number;
  placeholder?: string;
  slot: TemplateSectionSlot;
  title?: string;
}

export interface ResolvedCharacterConstraints {
  allowPlayerCharacter: boolean;
  maxCount: number | null;
  minCount: number;
}

export interface ResolvedTemplateSetup {
  activeBehavior?: PluginSessionBehaviorContribution;
  blockOverridesById: ReadonlyMap<PluginSetupBlockId, ResolvedSetupBlock>;
  blocks: readonly ResolvedSetupBlock[];
  characterConstraints: ResolvedCharacterConstraints;
  configSchema: readonly PluginConfigGroupSchema[];
  defaults: PluginSetupDefaults;
  hasSystemPromptBlock: boolean;
  mode: PluginSessionSetupMode;
  showLaunchFooter: boolean;
  showSidebarSetting: boolean;
  showTemplateHeader: boolean;
}

const DEFAULT_BLOCK_LAYOUT: Record<PluginSetupBlockId, { order: number; slot: TemplateSectionSlot }> = {
  "behavior-config": { order: 5, slot: "main" },
  characters: { order: 10, slot: "main" },
  "preset-prompts": { order: 20, slot: "main" },
  "system-prompt": { order: 30, slot: "main" },
  "output-format": { order: 35, slot: "main" },
  "user-prompt": { order: 40, slot: "main" },
  stage: { order: 10, slot: "sidebar" },
  runtime: { order: 20, slot: "sidebar" },
};

const DEFAULT_BASE_BLOCK_IDS: readonly PluginSetupBlockId[] = [
  "characters",
  "preset-prompts",
  "system-prompt",
  "user-prompt",
  "stage",
  "runtime",
];

function resolveCharacterConstraints(raw?: PluginSetupCharacterConstraints): ResolvedCharacterConstraints {
  const minCount = typeof raw?.minCount === "number" && raw.minCount > 0 ? Math.floor(raw.minCount) : 0;
  const maxRaw = typeof raw?.maxCount === "number" ? Math.floor(raw.maxCount) : null;
  const maxCount = maxRaw !== null && maxRaw >= Math.max(1, minCount) ? maxRaw : null;
  return {
    allowPlayerCharacter: raw?.allowPlayerCharacter !== false,
    maxCount,
    minCount,
  };
}

export function resolveTemplateSetup(behavior: PluginSessionBehaviorContribution | undefined): ResolvedTemplateSetup {
  const setup = behavior?.setup;
  const mode: PluginSessionSetupMode = setup?.mode === "custom_page" ? "custom_page" : "composed";
  const showTemplateHeader = setup?.showTemplateHeader !== false;
  const showSidebarSetting = setup?.showSidebar !== false;
  const showLaunchFooter = setup?.showLaunchFooter !== false;
  const configSchema = setup?.configSchema ?? [];
  const defaults: PluginSetupDefaults = setup?.defaults ?? {};
  const characterConstraints = resolveCharacterConstraints(setup?.characterConstraints);
  const excludeSet = new Set<PluginSetupBlockId>(setup?.excludeBlocks ?? []);

  let candidateBlocks: ResolvedSetupBlock[];
  if (setup?.blocks?.length) {
    candidateBlocks = setup.blocks.map((item, idx) => {
      const fallback = DEFAULT_BLOCK_LAYOUT[item.blockId];
      return {
        blockId: item.blockId,
        order: typeof item.order === "number" ? item.order : (idx + 1) * 10,
        ...(item.placeholder ? { placeholder: item.placeholder } : {}),
        slot: item.slot ?? fallback.slot,
        ...(item.title ? { title: item.title } : {}),
      };
    });
  } else {
    const ids: PluginSetupBlockId[] =
      configSchema.length > 0 ? ["behavior-config", ...DEFAULT_BASE_BLOCK_IDS] : [...DEFAULT_BASE_BLOCK_IDS];
    candidateBlocks = ids.map((blockId) => ({
      blockId,
      order: DEFAULT_BLOCK_LAYOUT[blockId].order,
      slot: DEFAULT_BLOCK_LAYOUT[blockId].slot,
    }));
  }

  const blocks = candidateBlocks
    .filter((block) => !excludeSet.has(block.blockId) && (showSidebarSetting || block.slot !== "sidebar"))
    .slice()
    .sort((left, right) => {
      if (left.slot !== right.slot) {
        return left.slot === "main" ? -1 : 1;
      }
      return left.order - right.order;
    });

  const blockOverridesById = new Map<PluginSetupBlockId, ResolvedSetupBlock>();
  for (const block of blocks) {
    blockOverridesById.set(block.blockId, block);
  }

  return {
    activeBehavior: behavior,
    blockOverridesById,
    blocks,
    characterConstraints,
    configSchema,
    defaults,
    hasSystemPromptBlock: blockOverridesById.has("system-prompt"),
    mode,
    showLaunchFooter,
    showSidebarSetting,
    showTemplateHeader,
  };
}

export function validateCharacterCount(
  count: number,
  constraints: ResolvedCharacterConstraints,
): {
  key: "template.validation.maxCharacters" | "template.validation.minCharacters";
  params: Record<string, number>;
} | null {
  if (constraints.minCount > 0 && count < constraints.minCount) {
    return { key: "template.validation.minCharacters", params: { min: constraints.minCount } };
  }
  if (constraints.maxCount !== null && count > constraints.maxCount) {
    return { key: "template.validation.maxCharacters", params: { max: constraints.maxCount } };
  }
  return null;
}
