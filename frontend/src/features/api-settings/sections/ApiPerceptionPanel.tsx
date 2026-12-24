import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { PerceptionSettingsSection } from "../PerceptionSettingsSection";
import type { ApiSettingsPageContext } from "../apiSettingsContext";

export function ApiPerceptionPanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  return (
    <PerceptionSettingsSection
      disabled={ctx.savePending}
      draft={ctx.draft}
      id={id}
      onChange={ctx.updateDraftSynced}
      savedModel={ctx.data.api_config.perception_model}
      savedUseGguf={ctx.data.api_config.perception_use_gguf}
    />
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiPerceptionPanel,
  id: "api-perception",
  isVisible: () => !isStandaloneRuntimeActive(),
  navLabelKey: "api.nav.perception",
  order: 50,
});
