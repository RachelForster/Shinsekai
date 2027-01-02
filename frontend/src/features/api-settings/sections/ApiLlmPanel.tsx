import { useMemo, useState } from "react";

import { countActiveLlmRoutingOverrides } from "../../../entities/config/llmRoutingSchema";
import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import { Button, Dialog, SchemaDrivenForm, definePageSection, type PageSectionProps } from "../../../shared/ui";
import { LlmConnectionSection } from "../LlmConnectionSection";
import { LlmFeatureRoutingDialog } from "../LlmFeatureRoutingDialog";
import type { ApiSettingsPageContext } from "../apiSettingsContext";
import { useApiLlmController } from "../controllers/useApiLlmController";

export function ApiLlmPanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  const { t } = useI18n();
  const llm = useApiLlmController(ctx);
  const [routingDialogOpen, setRoutingDialogOpen] = useState(false);

  const llmGroups = useMemo(() => ctx.apiSchema.filter((g) => g.id === "llm"), [ctx.apiSchema]);
  // Secondary models and Flex are applied by the Python runtime only.
  const showRoutingButton = !isStandaloneRuntimeActive();
  const routingActiveCount = useMemo(() => countActiveLlmRoutingOverrides(ctx.draft), [ctx.draft]);

  return (
    <>
      <LlmConnectionSection
        activeApiKey={llm.activeApiKey}
        activeModel={llm.activeModel}
        availableModelOptions={llm.availableModelOptions}
        connectionOk={llm.connectionOk}
        connectionTestPending={llm.connectionTestPending}
        disabled={ctx.savePending}
        draft={ctx.draft}
        fetchModelsPending={llm.fetchModelsPending}
        id={id}
        llmExtraSchema={llm.llmExtraSchema}
        llmProviderSelectOptions={llm.llmProviderSelectOptions}
        modelCandidateListId={llm.modelCandidateListId}
        modelUnsupportedThinking={llm.modelUnsupportedThinking}
        onAdapterExtraChange={(key, value) =>
          ctx.updateAdapterExtra("llm_extra_configs", ctx.draft.llm_provider, key, value)
        }
        onApplyQuickPreset={llm.applyQuickPreset}
        onDraftPatch={llm.updateDraftAndResetModelFetch}
        onFetchModels={llm.handleFetchModels}
        onOpenRoutingDialog={() => setRoutingDialogOpen(true)}
        onProviderChange={llm.updateProvider}
        onProviderMapChange={llm.updateProviderMap}
        onTestConnection={llm.handleTestLlmConnection}
        routingActiveCount={routingActiveCount}
        selectedOption={llm.selectedOption}
        showRoutingButton={showRoutingButton}
      />
      <SchemaDrivenForm
        collapsedGroupIds={["llm"]}
        disabled={ctx.savePending}
        errors={ctx.errors}
        groups={llmGroups}
        onChange={ctx.updateDraftSynced}
        value={ctx.draft}
      />
      <LlmFeatureRoutingDialog
        disabled={ctx.savePending}
        draft={ctx.draft}
        onApply={(patch) => ctx.updateDraft(patch)}
        onClose={() => setRoutingDialogOpen(false)}
        open={routingDialogOpen}
        providerOptions={llm.llmCatalogProviderOptions}
      />
      <Dialog
        closeLabel={t("common.close")}
        footer={
          <Button onClick={llm.closeConnectionDialog} variant="primary">
            {t("common.close")}
          </Button>
        }
        onClose={llm.closeConnectionDialog}
        open={llm.llmConnectionDialog !== null}
        title={t("api.llm.testTitle")}
      >
        <div className="api-page__llm-test-dialog-body" data-kind={llm.llmConnectionDialog?.kind ?? "error"}>
          {llm.llmConnectionDialog?.message ?? ""}
        </div>
      </Dialog>
    </>
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiLlmPanel,
  id: "api-llm",
  navLabelKey: "api.nav.llm",
  order: 20,
});
