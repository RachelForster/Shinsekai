import { useCallback, useMemo } from "react";

import { LLM_ROUTING_GROUP_IDS } from "../../../entities/config/llmRoutingSchema";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { useI18n } from "../../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../../shared/platform/runtimeTarget";
import {
  Button,
  Dialog,
  SchemaDrivenForm,
  type PageSectionProps,
  type SchemaFieldControlRenderer,
} from "../../../shared/ui";
import type { ApiConfig } from "../../../entities/config/types";
import { LlmConnectionSection } from "../LlmConnectionSection";
import { LlmSecondaryModelsEditor } from "../LlmSecondaryModelsEditor";
import type { ApiSettingsPageContext } from "../apiSettingsContext";
import { useApiLlmController } from "../controllers/useApiLlmController";

export function ApiLlmPanel({ ctx, id }: PageSectionProps<ApiSettingsPageContext>) {
  const { t } = useI18n();
  const llm = useApiLlmController(ctx);
  const llmGroups = useMemo(
    () =>
      ctx.apiSchema.filter(
        // Secondary models and Flex are applied by the Python runtime only.
        (g) => g.id === "llm" || (LLM_ROUTING_GROUP_IDS.includes(g.id) && !isStandaloneRuntimeActive()),
      ),
    [ctx.apiSchema],
  );
  const providerOptions = llm.llmCatalogProviderOptions;
  const renderSecondaryModels = useCallback<SchemaFieldControlRenderer<ApiConfig>>(
    ({ disabled, field, onChange }) =>
      field.name === "llm_secondary_models" ? (
        <LlmSecondaryModelsEditor
          disabled={disabled}
          draft={ctx.draft}
          onChange={(models: LlmSecondaryModel[]) => onChange(models)}
          providerOptions={providerOptions}
        />
      ) : undefined,
    [ctx.draft, providerOptions],
  );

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
        onProviderChange={llm.updateProvider}
        onProviderMapChange={llm.updateProviderMap}
        onTestConnection={llm.handleTestLlmConnection}
        selectedOption={llm.selectedOption}
      />
      <SchemaDrivenForm
        collapsedGroupIds={["llm", ...LLM_ROUTING_GROUP_IDS]}
        disabled={ctx.savePending}
        errors={ctx.errors}
        groups={llmGroups}
        onChange={ctx.updateDraftSynced}
        renderFieldControl={renderSecondaryModels}
        value={ctx.draft}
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
