import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { SystemSettingsPageContext } from "./systemSettingsContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const SYSTEM_SETTINGS_SECTIONS: readonly PageSectionDescriptor<SystemSettingsPageContext>[] =
  collectPageSections<SystemSettingsPageContext>(sectionModules);
