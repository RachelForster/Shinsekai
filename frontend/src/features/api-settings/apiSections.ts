import { collectPageSections, type PageSectionDescriptor } from "../../shared/ui";
import type { ApiSettingsPageContext } from "./apiSettingsContext";

const sectionModules = import.meta.glob<Record<string, unknown>>("./sections/*.tsx", { eager: true });

export const API_SETTINGS_SECTIONS: readonly PageSectionDescriptor<ApiSettingsPageContext>[] =
  collectPageSections<ApiSettingsPageContext>(sectionModules);
