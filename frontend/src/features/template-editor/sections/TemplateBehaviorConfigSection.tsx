import { useMemo } from "react";

import { useI18n } from "../../../shared/i18n";
import { pluginConfigGroupsToFormGroups } from "../../../shared/plugin/pluginConfigSchema";
import { definePageSection, SchemaDrivenForm, type PageSectionProps } from "../../../shared/ui";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";

export function TemplateBehaviorConfigSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();
  const groups = useMemo(() => pluginConfigGroupsToFormGroups([...ctx.setup.configSchema]), [ctx.setup.configSchema]);
  if (!groups.length) {
    return null;
  }
  const override = ctx.setup.blockOverridesById.get("behavior-config");
  const title = override?.title || t("template.bar.behaviorConfigTitle");

  return (
    <section className="template-user-prompt-card template-behavior-config-card" data-section="behavior-config">
      <div className="template-summary-bar__header">
        <span className="template-panel__label">{title}</span>
      </div>
      <div className="template-behavior-config-card__body">
        <SchemaDrivenForm
          groups={groups}
          onChange={(next) => ctx.setBehaviorConfig(next)}
          sectionIdPrefix="template-behavior"
          value={ctx.behaviorConfig}
        />
      </div>
    </section>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateBehaviorConfigSection,
  id: "behavior-config",
  order: 5,
  slot: "main",
});
