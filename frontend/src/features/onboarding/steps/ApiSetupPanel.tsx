import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { LlmQuickPreset } from "../../../entities/config/llmQuickPresets";
import {
  getTtsBundleRecommendation,
  testLlmConnection,
  ttsBundleRecommendationQueryKey,
} from "../../../entities/config/repository";
import type { ApiConfig } from "../../../entities/config/types";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import type { TtsBundleDownloadResult } from "../../../shared/platform/types";
import { EmptyState, QueryErrorState, useToast } from "../../../shared/ui";
import {
  applyDownloadedTtsBundle,
  llmDefaultBaseUrls,
  mergeModelOptions,
  normalizeTtsProvider,
  withCurrentOption,
} from "../../api-settings/apiSettingsUtils";
import { OnboardingPanelLayout } from "../OnboardingPanelLayout";
import {
  activeProviderValue,
  applyLlmQuickPresetToConfig,
  formatPersistedLlmSummary,
  isPersistedLlmConfigured,
  llmConfigKey,
  providerRequiresApiKey,
  resolveModelFieldHelp,
  updateProviderValue,
} from "../onboardingUtils";
import { useLlmConnectionDraft, type LlmDraftStore } from "../useLlmConnectionDraft";
import { useLlmModelList } from "../useLlmModelList";
import { LlmConnectionCard } from "./LlmConnectionCard";
import type { LlmConnectionProps } from "./LlmConnectionFields";
import { LlmServicePicker } from "./LlmServicePicker";
import { VoiceBundleCard } from "./VoiceBundleCard";

interface ApiSetupPanelProps {
  /** Keeps what was typed and is not stored yet while another step is open. */
  draftStore?: LlmDraftStore;
  flushSaveRef?: MutableRefObject<(() => Promise<boolean>) | null>;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ApiSetupPanel({ draftStore, flushSaveRef, onBusyChange, onDirtyChange }: ApiSetupPanelProps) {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const desktopOnlyHidden = isDesktopOnlyFeaturesHidden();
  const { showToast } = useToast();
  const {
    autoSave,
    canSave,
    configQuery,
    draft,
    draftKey,
    flush,
    getDraft,
    isDirty,
    isOvertaken,
    saveConfig,
    stored,
    updateDraft,
  } = useLlmConnectionDraft(draftStore);
  const { modelOptions, modelStatus, requestModelList } = useLlmModelList({
    draft,
    getDraft,
    isOvertaken,
    stored,
    updateDraft,
  });
  const recommendationQuery = useQuery({
    enabled: !desktopOnlyHidden,
    queryFn: getTtsBundleRecommendation,
    queryKey: ttsBundleRecommendationQueryKey,
    staleTime: 300_000,
  });

  const [verifiedLlmKey, setVerifiedLlmKey] = useState<string | null>(null);
  const [ttsBusy, setTtsBusy] = useState(false);

  const handleSaveTtsBundle = useCallback(
    (result: TtsBundleDownloadResult) => saveConfig((latest) => applyDownloadedTtsBundle(latest, result)),
    [saveConfig],
  );

  const providerOptions = configQuery.data?.adapter_catalog?.llm ?? [];
  const provider = draft?.llm_provider || providerOptions[0]?.value || "";
  const apiKey = activeProviderValue(draft?.llm_api_key, provider);
  const model = activeProviderValue(draft?.llm_model, provider);
  const baseUrl = draft?.llm_base_url ?? "";
  const requiresApiKey = providerRequiresApiKey(provider);

  const hasVerifiedBundledQwen3Tts = Boolean(configQuery.data?.tts_bundle_installed_paths?.["qwen3-tts-gguf"]?.trim());
  const isBundledQwen3TtsReady =
    normalizeTtsProvider(draft?.tts_provider ?? "") === "qwen3-tts-gguf" && hasVerifiedBundledQwen3Tts;

  const llmConfigured = isPersistedLlmConfigured(stored ?? undefined);
  const llmSummary = formatPersistedLlmSummary(stored ?? undefined);

  useEffect(() => {
    if (!flushSaveRef) {
      return;
    }
    flushSaveRef.current = flush;
    return () => {
      flushSaveRef.current = null;
    };
  }, [flush, flushSaveRef]);

  const testMutation = useMutation({
    mutationFn: async (next: ApiConfig) => {
      await flush();
      await testLlmConnection({
        apiKey: activeProviderValue(next.llm_api_key, next.llm_provider),
        baseUrl: next.llm_base_url,
        model: activeProviderValue(next.llm_model, next.llm_provider),
        provider: next.llm_provider,
      });
      return llmConfigKey(next);
    },
    onError(error) {
      setVerifiedLlmKey(null);
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(testedKey) {
      setVerifiedLlmKey(testedKey);
      showToast({ kind: "success", title: t("onboarding.api.connectionPassed") });
    },
  });

  const providerChoices = useMemo(() => {
    const base = providerOptions.length ? providerOptions : provider ? [{ label: provider, value: provider }] : [];
    return withCurrentOption(base, provider);
  }, [provider, providerOptions]);

  const availableModelOptions = useMemo(
    () =>
      modelOptions.length ? mergeModelOptions(modelOptions, model.trim() ? [{ id: model.trim(), tags: [] }] : []) : [],
    [model, modelOptions],
  );

  useEffect(() => {
    onBusyChange?.(testMutation.isPending || ttsBusy);
  }, [onBusyChange, testMutation.isPending, ttsBusy]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const modelFieldHelp = useMemo(() => resolveModelFieldHelp(modelStatus, t), [modelStatus, t]);

  const updateDraftAndModels = (updater: (current: ApiConfig) => ApiConfig) =>
    void requestModelList(updateDraft(updater));

  const handleProviderChange = (nextProvider: string) =>
    updateDraftAndModels((current) => {
      const nextBaseUrl =
        activeProviderValue(current.llm_base_urls, nextProvider) || llmDefaultBaseUrls[nextProvider] || "";
      return {
        ...current,
        llm_base_url: nextBaseUrl,
        llm_base_urls: updateProviderValue(current.llm_base_urls, nextProvider, nextBaseUrl),
        llm_provider: nextProvider,
      };
    });

  const handleApplyQuickPreset = (preset: LlmQuickPreset) =>
    updateDraftAndModels((current) => applyLlmQuickPresetToConfig(current, preset));

  const handleFieldBlurWithModelFetch = () => {
    void requestModelList(getDraft());
    autoSave.flush();
  };

  if (configQuery.isError && !stored) {
    return (
      <QueryErrorState
        error={configQuery.error}
        onRetry={() => void configQuery.refetch()}
        retryLabel={t("onboarding.actions.retry")}
        title={t("onboarding.toastFailed")}
      />
    );
  }

  if (!draft || !stored) {
    return <EmptyState title={t("onboarding.common.loading")} />;
  }

  const connection: LlmConnectionProps = {
    apiKey,
    autoSaveErrorMessage: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    availableModelOptions,
    baseUrl,
    canSave,
    isConnectionVerified: Boolean(verifiedLlmKey && verifiedLlmKey === draftKey),
    isDirty,
    llmConfigured,
    llmSummary,
    model,
    modelFieldHelp,
    onApiKeyBlur: handleFieldBlurWithModelFetch,
    onApiKeyChange: (nextApiKey) => {
      updateDraft((current) => ({
        ...current,
        llm_api_key: updateProviderValue(current.llm_api_key, provider, nextApiKey),
      }));
    },
    onApplyQuickPreset: handleApplyQuickPreset,
    onAutoSaveRetry: autoSave.retry,
    onBaseUrlBlur: handleFieldBlurWithModelFetch,
    onBaseUrlChange: (nextBaseUrl) => {
      updateDraft((current) => ({
        ...current,
        llm_base_url: nextBaseUrl,
        llm_base_urls: updateProviderValue(current.llm_base_urls, provider, nextBaseUrl),
      }));
    },
    onModelBlur: () => autoSave.flush(),
    onModelChange: (value) =>
      updateDraft((current) => ({
        ...current,
        llm_model: updateProviderValue(current.llm_model, provider, value),
      })),
    onProviderChange: handleProviderChange,
    onTestConnection: () => testMutation.mutate(draft),
    provider,
    providerChoices,
    requiresApiKey,
    testing: testMutation.isPending,
  };

  return (
    <OnboardingPanelLayout
      description={t(isPhone ? "onboarding.mobile.api.description" : "onboarding.quick.api.description")}
      done={llmConfigured && !isDirty}
      title={t(isPhone ? "onboarding.mobile.api.title" : "onboarding.quick.api.title")}
    >
      {isPhone ? <LlmConnectionCard {...connection} /> : <LlmServicePicker {...connection} />}

      {desktopOnlyHidden ? null : (
        <VoiceBundleCard
          baseApiConfig={stored}
          isBundledQwen3TtsReady={isBundledQwen3TtsReady}
          onBusyChange={setTtsBusy}
          onRetryRecommendation={() => void recommendationQuery.refetch()}
          onSaveTtsBundle={handleSaveTtsBundle}
          recommendation={recommendationQuery.data}
          recommendationError={recommendationQuery.isError}
          recommendationLoading={recommendationQuery.isLoading || recommendationQuery.isFetching}
        />
      )}
    </OnboardingPanelLayout>
  );
}
