import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { ResourceLinksSection } from "../ResourceLinksSection";
import type { ApiSettingsPageContext } from "../apiSettingsContext";

export function ApiResourceLinksPanel({ id }: PageSectionProps<ApiSettingsPageContext>) {
  return <ResourceLinksSection id={id} />;
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiResourceLinksPanel,
  id: "api-links",
  navLabelKey: "api.links.title",
  order: 100,
});
