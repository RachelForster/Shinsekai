import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, PlugZap, Save, Search } from "lucide-react";

import {
  configQueryKey,
  fetchLlmModels,
  getAppConfig,
  getTtsBundleRecommendation,
  saveApiConfig,
  testLlmConnection,
  ttsBundleRecommendationQueryKey,
} from "../../../entities/config/repository";
import type { ApiConfig } from "../../../entities/config/types";
import { formatLlmProviderLabel, useI18n } from "../../../shared/i18n";
import type { LlmModelOption, TtsBundleDownloadResult } from "../../../shared/platform/types";
import { AsyncButton, Button, EmptyState, QueryErrorState, Select, TextInput, useToast } from "../../../shared/ui";
import {
  applyDownloadedTtsBundle,
  llmDefaultBaseUrls,
  mergeModelOptions,
  normalizeProviderBaseUrls,
  normalizeTtsProvider,
} from "../../api-settings/apiSettingsUtils";
import { EditableModelSelect } from "../../api-settings/EditableModelSelect";
import { FieldBlock, OnboardingPanelLayout } from "../OnboardingPanelLayout";
import {
  activeProviderValue,
  defaultModelPlaceholder,
  formatPersistedLlmSummary,
  isLlmDraftComplete,
  isPersistedLlmConfigured,
  providerRequiresApiKey,
  updateProviderValue,
} from "../onboardingUtils";
import { VoiceBundleCard } from "./VoiceBundleCard";

interface ApiSetupPanelProps {
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ApiSetupPanel({ onBusyChange, onDirtyChange }: ApiSetupPanelProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const recommendationQuery = useQuery({
    queryFn: getTtsBundleRecommendation,
    queryKey: ttsBundleRecommendationQueryKey,
    staleTime: 300_000,
  });
  const [draft, setDraft] = useState<ApiConfig | null>(null);
  const [modelOptions, setModelOptions] = useState<LlmModelOption[]>([]);
  const [ttsBusy, setTtsBusy] = useState(false);

  const persistedApiConfig = useMemo(
    () => (configQuery.data?.api_config ? normalizeProviderBaseUrls(configQuery.data.api_config) : null),
    [configQuery.data?.api_config],
  );

  useEffect(() => {
    if (persistedApiConfig && !draft) {
      setDraft(persistedApiConfig);
    }
  }, [draft, persistedApiConfig]);

  const providerOptions = configQuery.data?.adapter_catalog?.llm ?? [];
  const provider = draft?.llm_provider || providerOptions[0]?.value || "";
  const apiKey = activeProviderValue(draft?.llm_api_key, provider);
  const model = activeProviderValue(draft?.llm_model, provider);
  const baseUrl = draft?.llm_base_url ?? "";
  const requiresApiKey = providerRequiresApiKey(provider);

  const hasVerifiedBundledQwen3Tts = Boolean(configQuery.data?.tts_bundle_installed_paths?.["qwen3-tts-gguf"]?.trim());
  const isBundledQwen3TtsReady =
    normalizeTtsProvider(draft?.tts_provider ?? "") === "qwen3-tts-gguf" && hasVerifiedBundledQwen3Tts;

  const isDirty = useMemo(() => {
    if (!draft || !persistedApiConfig) {
      return false;
    }
    return (
      draft.llm_provider !== persistedApiConfig.llm_provider ||
      (draft.llm_base_url ?? "").trim() !== (persistedApiConfig.llm_base_url ?? "").trim() ||
      activeProviderValue(draft.llm_api_key, draft.llm_provider) !==
        activeProviderValue(persistedApiConfig.llm_api_key, persistedApiConfig.llm_provider) ||
      activeProviderValue(draft.llm_model, draft.llm_provider).trim() !==
        activeProviderValue(persistedApiConfig.llm_model, persistedApiConfig.llm_provider).trim()
    );
  }, [draft, persistedApiConfig]);

  const llmConfigured = isPersistedLlmConfigured(persistedApiConfig ?? undefined);
  const llmSummary = formatPersistedLlmSummary(persistedApiConfig ?? undefined);
  const canFetchModels = Boolean(provider && baseUrl.trim() && (!requiresApiKey || apiKey.trim()));
  const canSave = Boolean(draft && isLlmDraftComplete(draft));

  const providerChoices = useMemo(() => {
    if (providerOptions.length) {
      return providerOptions;
    }
    return provider ? [{ label: provider, value: provider }] : [];
  }, [provider, providerOptions]);

  const availableModelOptions = useMemo(
    () =>
      modelOptions.length ? mergeModelOptions(modelOptions, model.trim() ? [{ id: model.trim(), tags: [] }] : []) : [],
    [model, modelOptions],
  );

  const syncSavedConfig = useCallback(
    (saved: ApiConfig) => {
      queryClient.setQueryData(configQueryKey, (current: typeof configQuery.data) =>
        current ? { ...current, api_config: saved } : current,
      );
      setDraft(normalizeProviderBaseUrls(saved));
    },
    [queryClient],
  );

  const saveMutation = useMutation({
    mutationFn: (next: ApiConfig) => saveApiConfig(next),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(saved) {
      syncSavedConfig(saved);
      showToast({ kind: "success", title: t("onboarding.actions.saved") });
    },
  });

  const modelsMutation = useMutation({
    mutationFn: () => fetchLlmModels({ apiKey, baseUrl, provider }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(result) {
      setModelOptions(result);
      if (!result.length) {
        showToast({
          kind: "info",
          message: t("onboarding.api.modelsEmpty"),
          title: t("onboarding.actions.fetchModels"),
        });
        return;
      }
      if (!model.trim() && result[0]?.id) {
        setDraft((current) =>
          current
            ? {
                ...current,
                llm_model: updateProviderValue(current.llm_model, provider, result[0].id),
              }
            : current,
        );
      }
      showToast({
        kind: "success",
        message: t("onboarding.api.modelsFetched", { count: result.length }),
        title: t("onboarding.actions.fetchModels"),
      });
    },
  });

  const testAndSaveMutation = useMutation({
    mutationFn: async (next: ApiConfig) => {
      await testLlmConnection({
        apiKey: activeProviderValue(next.llm_api_key, next.llm_provider),
        baseUrl: next.llm_base_url,
        model: activeProviderValue(next.llm_model, next.llm_provider),
        provider: next.llm_provider,
      });
      return saveApiConfig(next);
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(saved) {
      syncSavedConfig(saved);
      showToast({ kind: "success", title: t("onboarding.api.connected") });
    },
  });

  const llmBusy = saveMutation.isPending || testAndSaveMutation.isPending || modelsMutation.isPending;

  useEffect(() => {
    onBusyChange?.(llmBusy || ttsBusy);
  }, [llmBusy, onBusyChange, ttsBusy]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleTtsApplied = useCallback((result: TtsBundleDownloadResult) => {
    setDraft((current) => (current ? applyDownloadedTtsBundle(current, result) : current));
  }, []);

  if (configQuery.isLoading || !draft || !persistedApiConfig) {
    return <EmptyState title={t("onboarding.common.loading")} />;
  }

  if (configQuery.isError) {
    return (
      <QueryErrorState
        error={configQuery.error}
        onRetry={() => void configQuery.refetch()}
        retryLabel={t("onboarding.actions.retry")}
        title={t("onboarding.toastFailed")}
      />
    );
  }

  return (
    <OnboardingPanelLayout
      description={t("onboarding.api.description")}
      done={llmConfigured && !isDirty}
      title={t("onboarding.api.title")}
    >
      <section className="onboarding-section-card">
        <div className="onboarding-section-card__header">
          <div>
            <h3>{t("onboarding.api.llmSectionTitle")}</h3>
            <p>{t("onboarding.api.llmSectionDesc")}</p>
          </div>
          {llmConfigured && !isDirty && llmSummary ? (
            <span className="onboarding-inline-status">
              <CheckCircle2 aria-hidden size={15} />
              <span>{t("onboarding.api.llmReadyStatus", { summary: llmSummary })}</span>
            </span>
          ) : null}
        </div>

        <div className="onboarding-form-grid">
          <FieldBlock label={t("onboarding.api.provider")}>
            <Select
              disabled={llmBusy}
              onChange={(event) => {
                const nextProvider = event.target.value;
                setModelOptions([]);
                setDraft((current) => {
                  if (!current) return current;
                  const nextBaseUrl =
                    activeProviderValue(current.llm_base_urls, nextProvider) || llmDefaultBaseUrls[nextProvider] || "";
                  return {
                    ...current,
                    llm_base_url: nextBaseUrl,
                    llm_base_urls: updateProviderValue(current.llm_base_urls, nextProvider, nextBaseUrl),
                    llm_provider: nextProvider,
                  };
                });
              }}
              value={provider}
            >
              {providerChoices.map((option) => (
                <option key={option.value} value={option.value}>
                  {formatLlmProviderLabel(option.value, t, option.label)}
                </option>
              ))}
            </Select>
          </FieldBlock>

          <FieldBlock label={t("onboarding.api.baseUrl")}>
            <TextInput
              disabled={llmBusy}
              onChange={(event) => {
                const nextBaseUrl = event.target.value;
                setModelOptions([]);
                setDraft((current) =>
                  current
                    ? {
                        ...current,
                        llm_base_url: nextBaseUrl,
                        llm_base_urls: updateProviderValue(current.llm_base_urls, provider, nextBaseUrl),
                      }
                    : current,
                );
              }}
              placeholder={llmDefaultBaseUrls[provider] || "https://api.openai.com/v1"}
              value={baseUrl}
            />
          </FieldBlock>

          <FieldBlock
            help={!requiresApiKey ? t("onboarding.api.apiKeyOptionalOllama") : undefined}
            label={t("onboarding.api.apiKey")}
          >
            <TextInput
              disabled={llmBusy}
              onChange={(event) =>
                setDraft((current) =>
                  current
                    ? {
                        ...current,
                        llm_api_key: updateProviderValue(current.llm_api_key, provider, event.target.value),
                      }
                    : current,
                )
              }
              type="password"
              value={apiKey}
            />
          </FieldBlock>

          <FieldBlock label={t("onboarding.api.model")}>
            <EditableModelSelect
              disabled={llmBusy}
              id="onboarding-llm-model-candidates"
              onChange={(value) =>
                setDraft((current) =>
                  current
                    ? {
                        ...current,
                        llm_model: updateProviderValue(current.llm_model, provider, value),
                      }
                    : current,
                )
              }
              options={availableModelOptions}
              placeholder={defaultModelPlaceholder(provider)}
              value={model}
            />
          </FieldBlock>
        </div>

        <div className="onboarding-section-card__footer">
          {!canSave ? (
            <p className="onboarding-field-hint">
              {t(requiresApiKey ? "onboarding.api.missingFieldsHint" : "onboarding.api.missingFieldsHintNoKey")}
            </p>
          ) : (
            <span />
          )}
          <div className="onboarding-panel-inline-actions">
            <Button
              disabled={!canFetchModels || llmBusy}
              icon={<Search aria-hidden size={16} />}
              loading={modelsMutation.isPending}
              onClick={() => modelsMutation.mutate()}
            >
              {t("onboarding.actions.fetchModels")}
            </Button>
            <AsyncButton
              disabled={!canSave || llmBusy}
              icon={<Save aria-hidden size={16} />}
              loading={saveMutation.isPending}
              onClick={() => draft && saveMutation.mutate(draft)}
            >
              {t("onboarding.actions.saveOnly")}
            </AsyncButton>
            <AsyncButton
              disabled={!canSave || llmBusy}
              icon={<PlugZap aria-hidden size={16} />}
              loading={testAndSaveMutation.isPending}
              onClick={() => draft && testAndSaveMutation.mutate(draft)}
              variant="primary"
            >
              {t("onboarding.actions.testAndSave")}
            </AsyncButton>
          </div>
        </div>
      </section>

      <VoiceBundleCard
        baseApiConfig={persistedApiConfig}
        defaultOpen={!isBundledQwen3TtsReady}
        isBundledQwen3TtsReady={isBundledQwen3TtsReady}
        onBusyChange={setTtsBusy}
        onRetryRecommendation={() => void recommendationQuery.refetch()}
        onTtsApplied={handleTtsApplied}
        recommendation={recommendationQuery.data}
        recommendationError={recommendationQuery.isError}
        recommendationLoading={recommendationQuery.isLoading || recommendationQuery.isFetching}
      />
    </OnboardingPanelLayout>
  );
}
