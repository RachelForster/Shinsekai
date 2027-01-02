import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { BackgroundPageContext } from "./backgroundContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const BACKGROUND_MANAGER_SECTIONS: readonly PageSectionDescriptor<BackgroundPageContext>[] =
  collectPageSections<BackgroundPageContext>(sectionModules);
