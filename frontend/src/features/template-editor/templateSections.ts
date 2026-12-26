import type { PluginSetupBlockId } from "../../shared/platform/types";
import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { TemplateEditorContext, TemplateSectionSlot } from "./templateContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const TEMPLATE_EDITOR_SECTIONS: readonly PageSectionDescriptor<TemplateEditorContext, TemplateSectionSlot>[] =
  collectPageSections<TemplateEditorContext, TemplateSectionSlot>(sectionModules);

export const TEMPLATE_EDITOR_SECTION_MAP: ReadonlyMap<
  PluginSetupBlockId,
  PageSectionDescriptor<TemplateEditorContext, TemplateSectionSlot>
> = new Map(TEMPLATE_EDITOR_SECTIONS.map((section) => [section.id as PluginSetupBlockId, section]));
