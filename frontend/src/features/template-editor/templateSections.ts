import type { PluginSetupBlockId } from "../../shared/platform/types";
import type { PageSectionDescriptor } from "../../shared/ui";
import type { TemplateEditorContext, TemplateSectionSlot } from "./templateContext";
import { TemplateBehaviorConfigSection } from "./sections/TemplateBehaviorConfigSection";
import { TemplateCharactersSection } from "./sections/TemplateCharactersSection";
import { TemplateOutputFormatSection } from "./sections/TemplateOutputFormatSection";
import { TemplatePresetPromptsSection } from "./sections/TemplatePresetPromptsSection";
import { TemplateRuntimeSection } from "./sections/TemplateRuntimeSection";
import { TemplateStageSection } from "./sections/TemplateStageSection";
import { TemplateSystemPromptSection } from "./sections/TemplateSystemPromptSection";
import { TemplateUserPromptSection } from "./sections/TemplateUserPromptSection";

export const TEMPLATE_EDITOR_SECTIONS: readonly PageSectionDescriptor<TemplateEditorContext, TemplateSectionSlot>[] = [
  {
    Component: TemplateBehaviorConfigSection,
    id: "behavior-config",
    order: 5,
    slot: "main",
  },
  {
    Component: TemplateCharactersSection,
    id: "characters",
    order: 10,
    slot: "main",
  },
  {
    Component: TemplatePresetPromptsSection,
    id: "preset-prompts",
    order: 20,
    slot: "main",
  },
  {
    Component: TemplateSystemPromptSection,
    id: "system-prompt",
    order: 30,
    slot: "main",
  },
  {
    Component: TemplateOutputFormatSection,
    id: "output-format",
    order: 35,
    slot: "main",
  },
  {
    Component: TemplateUserPromptSection,
    id: "user-prompt",
    order: 40,
    slot: "main",
  },
  {
    Component: TemplateStageSection,
    id: "stage",
    order: 10,
    slot: "sidebar",
  },
  {
    Component: TemplateRuntimeSection,
    id: "runtime",
    order: 20,
    slot: "sidebar",
  },
];

export const TEMPLATE_EDITOR_SECTION_MAP: ReadonlyMap<
  PluginSetupBlockId,
  PageSectionDescriptor<TemplateEditorContext, TemplateSectionSlot>
> = new Map(TEMPLATE_EDITOR_SECTIONS.map((section) => [section.id as PluginSetupBlockId, section]));
