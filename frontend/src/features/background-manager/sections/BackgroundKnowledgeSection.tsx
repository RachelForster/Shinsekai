import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { KnowledgeManagerPage } from "../../knowledge-manager/KnowledgeManagerPage";
import type { BackgroundPageContext } from "../backgroundContext";

export function BackgroundKnowledgeSection({ id }: PageSectionProps<BackgroundPageContext>) {
  const { t } = useI18n();

  return (
    <section aria-label={t("knowledge.title")} className="section page-section-anchor" id={id}>
      <KnowledgeManagerPage embedded />
    </section>
  );
}

export const pageSection = definePageSection<BackgroundPageContext>({
  Component: BackgroundKnowledgeSection,
  id: "background-knowledge",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "knowledge.title",
  order: 40,
});
