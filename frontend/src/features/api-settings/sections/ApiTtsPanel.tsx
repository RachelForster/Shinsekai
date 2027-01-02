import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { TtsBundleSection } from "../TtsBundleSection";
import { TtsSetupSection } from "../TtsSetupSection";
import type { ApiSettingsPageContext } from "../apiSettingsContext";
import { adapterSchema } from "../apiSettingsUtils";
import { useApiTtsController } from "../controllers/useApiTtsController";
import { normalizeTtsProvider } from "../ttsProviderUtils";
import { resolveTtsExtraConfig } from "../ttsSetupUtils";

export function ApiTtsPanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  const tts = useApiTtsController(ctx);
  const rawProvider = ctx.draft.tts_provider;
  const canonicalProvider = normalizeTtsProvider(rawProvider);
  const rawSchema = adapterSchema(ctx.adapterCatalog?.tts, rawProvider);
  const ttsExtraSchema =
    Object.keys(rawSchema).length > 0 ? rawSchema : adapterSchema(ctx.adapterCatalog?.tts, canonicalProvider);
  const extraValues = resolveTtsExtraConfig(ctx.draft, rawProvider);
  const targetExtraKey =
    canonicalProvider && canonicalProvider !== "none" ? canonicalProvider : rawProvider.trim() || canonicalProvider;

  return (
    <>
      <TtsSetupSection
        bundleDownloadPending={tts.downloadPending}
        catalog={ctx.adapterCatalog}
        characters={ctx.data.characters}
        desktopOnlyHidden={tts.desktopOnlyHidden}
        disabled={ctx.savePending}
        draft={ctx.draft}
        errors={ctx.errors}
        extraSchema={ttsExtraSchema}
        extraValues={extraValues}
        id={id}
        installedTtsBundlePath={ctx.installedTtsBundlePathForProvider(targetExtraKey)}
        onAdapterExtraChange={(key, value) => ctx.updateAdapterExtra("tts_extra_configs", targetExtraKey, key, value)}
        onChange={tts.updateTtsDraftFromSchema}
        onOpenBundleDialog={tts.desktopOnlyHidden ? undefined : tts.openTtsBundleDialog}
      />
      {tts.desktopOnlyHidden ? null : (
        <TtsBundleSection
          canCancelDownload={tts.canCancelDownload}
          cancelPending={tts.cancelPending}
          dialogOpen={tts.dialogOpen}
          downloadPending={tts.downloadPending}
          error={tts.error}
          hideTriggerCard
          kind={tts.kind}
          onCancelDownload={tts.onCancelDownload}
          onCloseDialog={tts.closeDialog}
          onKindChange={tts.onKindChange}
          onOpenDialog={tts.openTtsBundleDialog}
          onStartDownload={tts.onStartDownload}
          recommendation={tts.recommendation}
          recommendationError={tts.recommendationError}
          recommendationLoading={tts.recommendationLoading}
          savePending={ctx.savePending}
          task={tts.task}
        />
      )}
    </>
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiTtsPanel,
  id: "api-tts",
  navLabelKey: "api.nav.tts",
  order: 30,
});
