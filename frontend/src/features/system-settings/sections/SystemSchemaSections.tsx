import type { SystemConfig } from "../../../entities/config/types";
import type { FormGroupSchema } from "../../../shared/form-schema";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import {
  definePageSections,
  SchemaDrivenForm,
  type PageSectionDescriptor,
  type PageSectionProps,
} from "../../../shared/ui";
import { systemGeneralGroups, systemRemainingGroups, type SystemSettingsPageContext } from "../systemSettingsContext";

const desktopOnlyVisible = () => !isDesktopOnlyFeaturesHidden();

export function createSystemGroupComponent(group: FormGroupSchema<SystemConfig>) {
  return function SystemSchemaGroupSection({ ctx }: PageSectionProps<SystemSettingsPageContext>) {
    return (
      <SchemaDrivenForm
        disabled={ctx.savePending}
        errors={ctx.errors}
        groups={[group]}
        onChange={ctx.setDraft}
        sectionIdPrefix="system-"
        value={ctx.draft}
      />
    );
  };
}

function createSchemaGroupDescriptor(
  group: FormGroupSchema<SystemConfig>,
  order: number,
): PageSectionDescriptor<SystemSettingsPageContext> {
  return {
    Component: createSystemGroupComponent(group),
    id: `system-${group.id}`,
    ...(group.id === "mirrors" ? { isVisible: desktopOnlyVisible } : {}),
    navLabel: group.title,
    navLabelKey: group.titleKey,
    order,
  };
}

export const pageSections = definePageSections<SystemSettingsPageContext>([
  ...systemGeneralGroups.map((group, index) => createSchemaGroupDescriptor(group, 40 + index)),
  ...systemRemainingGroups.map((group, index) => createSchemaGroupDescriptor(group, 70 + index * 10)),
]);
