import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { KnowledgeSettingsSection } from "../KnowledgeSettingsSection";
import type { ApiSettingsPageContext } from "../apiSettingsContext";

export function ApiKnowledgePanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  return (
    <KnowledgeSettingsSection disabled={ctx.savePending} draft={ctx.draft} id={id} onChange={ctx.updateDraftSynced} />
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiKnowledgePanel,
  id: "api-knowledge",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "api.knowledge.title",
  order: 70,
});
