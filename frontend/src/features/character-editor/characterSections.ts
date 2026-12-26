import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { CharacterPageContext, CharacterSectionSlot } from "./characterContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const CHARACTER_EDITOR_SECTIONS: readonly PageSectionDescriptor<CharacterPageContext, CharacterSectionSlot>[] =
  collectPageSections<CharacterPageContext, CharacterSectionSlot>(sectionModules);
