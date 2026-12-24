import type { PluginConfigGroupI18n, PluginConfigGroupSchema } from "./pluginTypes";
import type { DialogOutputFormatId, MediaSelectionMode, MemoryMode } from "./workspaceTypes";

export type PluginSetupBlockId =
  | "characters"
  | "preset-prompts"
  | "system-prompt"
  | "output-format"
  | "user-prompt"
  | "stage"
  | "runtime"
  | "behavior-config";

export type PluginSessionSetupMode = "composed" | "custom_page";

export interface PluginSetupBlockI18nEntry {
  placeholder?: string;
  title?: string;
}

export interface PluginSetupBlockRef {
  blockId: PluginSetupBlockId;
  i18n?: Record<string, PluginSetupBlockI18nEntry>;
  order?: number;
  placeholder?: string;
  slot?: "main" | "sidebar";
  title?: string;
}

export interface PluginSetupCharacterConstraints {
  allowPlayerCharacter?: boolean;
  maxCount?: number | null;
  minCount?: number;
}

export interface PluginSetupDefaults {
  autoOutfitSwitch?: boolean;
  background?: string;
  baseScenario?: string;
  mediaSelectionMode?: MediaSelectionMode;
  memoryMode?: MemoryMode;
  outputFormat?: DialogOutputFormatId;
  showInitialSprite?: boolean;
  systemPrompt?: string;
  templateId?: string;
  useCg?: boolean;
}

export interface PluginSessionSetupSpec {
  blocks?: PluginSetupBlockRef[];
  characterConstraints?: PluginSetupCharacterConstraints;
  configI18n?: Record<string, { groups?: Record<string, PluginConfigGroupI18n> }>;
  configSchema?: PluginConfigGroupSchema[];
  defaults?: PluginSetupDefaults;
  excludeBlocks?: PluginSetupBlockId[];
  frontendUrl?: string;
  minHeight?: number;
  mode: PluginSessionSetupMode;
  pageId?: string;
  pageRegistered?: boolean;
  showLaunchFooter?: boolean;
  showSidebar?: boolean;
  showTemplateHeader?: boolean;
}
