import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { T2iSetupSection } from "../T2iSetupSection";
import { adapterSchema, resolveT2iExtraConfig, t2iProviderSelectOptions } from "../apiSettingsUtils";
import type { ApiSettingsPageContext } from "../apiSettingsContext";

export function ApiT2iPanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  const { t } = useI18n();
  const t2iProviderOptions = t2iProviderSelectOptions(ctx.adapterCatalog, ctx.draft.t2i_provider, t);
  const t2iExtraSchema = adapterSchema(ctx.adapterCatalog?.t2i, ctx.draft.t2i_provider);
  const providerKey = ctx.draft.t2i_provider.trim().toLowerCase() || ctx.draft.t2i_provider;

  return (
    <T2iSetupSection
      disabled={ctx.savePending}
      draft={ctx.draft}
      errors={ctx.errors}
      extraSchema={t2iExtraSchema}
      extraValues={resolveT2iExtraConfig(ctx.draft, ctx.draft.t2i_provider)}
      id={id}
      onAdapterExtraChange={(key, value) => ctx.updateAdapterExtra("t2i_extra_configs", providerKey, key, value)}
      onChange={ctx.updateDraftSynced}
      providerOptions={t2iProviderOptions}
    />
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiT2iPanel,
  id: "api-t2i",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "api.nav.t2i",
  order: 80,
});
