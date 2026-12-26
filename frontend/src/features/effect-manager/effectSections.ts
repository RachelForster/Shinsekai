import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { EffectPageContext } from "./effectContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const EFFECT_MANAGER_SECTIONS: readonly PageSectionDescriptor<EffectPageContext>[] =
  collectPageSections<EffectPageContext>(sectionModules);
