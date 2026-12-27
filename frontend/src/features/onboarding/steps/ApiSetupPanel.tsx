import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { LlmQuickPreset } from "../../../entities/config/llmQuickPresets";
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
import { useDebouncedAutoSave } from "../../../shared/hooks/useDebouncedAutoSave";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import type { LlmModelOption, TtsBundleDownloadResult } from "../../../shared/platform/types";
import { EmptyState, QueryErrorState, useToast } from "../../../shared/ui";
import {
  applyDownloadedTtsBundle,
  llmDefaultBaseUrls,
  mergeModelOptions,
  normalizeProviderBaseUrls,
  normalizeTtsProvider,
  withCurrentOption,
} from "../../api-settings/apiSettingsUtils";
import { OnboardingPanelLayout } from "../OnboardingPanelLayout";
import {
  activeProviderValue,
  applyLlmQuickPresetToConfig,
  formatPersistedLlmSummary,
  isLlmDraftComplete,
  isPersistedLlmConfigured,
  llmAutoFetchKey,
  llmConfigKey,
  mergeLlmFieldsIntoConfig,
  providerRequiresApiKey,
  resolveModelFieldHelp,
  updateProviderValue,
  type ModelFetchStatus,
} from "../onboardingUtils";
import { LlmConnectionCard } from "./LlmConnectionCard";
import type { LlmConnectionProps } from "./LlmConnectionFields";
import { LlmServicePicker } from "./LlmServicePicker";
import { VoiceBundleCard } from "./VoiceBundleCard";

type AppConfigResult = Awaited<ReturnType<typeof getAppConfig>>;

interface ApiSetupPanelProps {
  flushSaveRef?: MutableRefObject<(() => Promise<boolean>) | null>;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ApiSetupPanel({ flushSaveRef, onBusyChange, onDirtyChange }: ApiSetupPanelProps) {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const desktopOnlyHidden = isDesktopOnlyFeaturesHidden();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const recommendationQuery = useQuery({
    enabled: !desktopOnlyHidden,
    queryFn: getTtsBundleRecommendation,
    queryKey: ttsBundleRecommendationQueryKey,
    staleTime: 300_000,
  });

  const [draft, setDraft] = useState<ApiConfig | null>(null);
  const draftRef = useRef<ApiConfig | null>(null);
  draftRef.current = draft;

  const [modelOptions, setModelOptions] = useState<LlmModelOption[]>([]);
  const [modelFetchStatus, setModelFetchStatus] = useState<ModelFetchStatus>({ kind: "idle" });
  const [verifiedLlmKey, setVerifiedLlmKey] = useState<string | null>(null);
  const [ttsBusy, setTtsBusy] = useState(false);

  const mountedRef = useRef(true);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const lastAutoFetchKeyRef = useRef<string | null>(null);
  const modelFetchSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistedApiConfig = useMemo(
    () => (configQuery.data?.api_config ? normalizeProviderBaseUrls(configQuery.data.api_config) : null),
    [configQuery.data?.api_config],
  );
  const persistedApiConfigRef = useRef<ApiConfig | null>(null);
  persistedApiConfigRef.current = persistedApiConfig;

  useEffect(() => {
    if (persistedApiConfig && !draft) {
      draftRef.current = persistedApiConfig;
      setDraft(persistedApiConfig);
      if (lastAutoFetchKeyRef.current === null) {
        lastAutoFetchKeyRef.current = llmAutoFetchKey(persistedApiConfig);
      }
    }
  }, [draft, persistedApiConfig]);

  const updateDraft = useCallback((updater: (current: ApiConfig) => ApiConfig) => {
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const next = updater(current);
      draftRef.current = next;
      return next;
    });
  }, []);

  const enqueueApiConfigPatch = useCallback(
    (patch: (latest: ApiConfig) => ApiConfig): Promise<ApiConfig> => {
      const run = async (): Promise<ApiConfig> => {
        const cached = queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config;
        const latestBase = normalizeProviderBaseUrls(cached ?? persistedApiConfigRef.current ?? draftRef.current!);
        const payload = patch(latestBase);
        const saved = await saveApiConfig(payload);
        queryClient.setQueryData<AppConfigResult>(configQueryKey, (current) =>
          current ? { ...current, api_config: saved } : current,
        );
        return saved;
      };
      const chained = saveQueueRef.current.then(run, run);
      saveQueueRef.current = chained.catch(() => undefined);
      return chained;
    },
    [queryClient],
  );

  const handleSaveTtsBundle = useCallback(
    (result: TtsBundleDownloadResult): Promise<ApiConfig> => {
      updateDraft((current) => applyDownloadedTtsBundle(current, result));
      return enqueueApiConfigPatch((latest) => applyDownloadedTtsBundle(latest, result));
    },
    [enqueueApiConfigPatch, updateDraft],
  );

  const providerOptions = configQuery.data?.adapter_catalog?.llm ?? [];
  const provider = draft?.llm_provider || providerOptions[0]?.value || "";
  const apiKey = activeProviderValue(draft?.llm_api_key, provider);
  const model = activeProviderValue(draft?.llm_model, provider);
  const baseUrl = draft?.llm_base_url ?? "";
  const requiresApiKey = providerRequiresApiKey(provider);

  const currentAutoFetchKey = llmAutoFetchKey(draft);
  const currentFetchKeyRef = useRef(currentAutoFetchKey);
  currentFetchKeyRef.current = currentAutoFetchKey;

  const hasVerifiedBundledQwen3Tts = Boolean(configQuery.data?.tts_bundle_installed_paths?.["qwen3-tts-gguf"]?.trim());
  const isBundledQwen3TtsReady =
    normalizeTtsProvider(draft?.tts_provider ?? "") === "qwen3-tts-gguf" && hasVerifiedBundledQwen3Tts;

  const baselineLlmKey = useMemo(() => llmConfigKey(persistedApiConfig), [persistedApiConfig]);
  const currentLlmKey = useMemo(() => llmConfigKey(draft), [draft]);
  const isDirty = Boolean(draft && persistedApiConfig && currentLlmKey !== baselineLlmKey);

  const llmConfigured = isPersistedLlmConfigured(persistedApiConfig ?? undefined);
  const llmSummary = formatPersistedLlmSummary(persistedApiConfig ?? undefined);
  const canSave = Boolean(draft && isLlmDraftComplete(draft));

  const autoSave = useDebouncedAutoSave<ApiConfig>({
    baselineKey: baselineLlmKey,
    buildPayload: () => draftRef.current!,
    currentKey: currentLlmKey,
    debounceMs: 400,
    enabled: canSave && Boolean(persistedApiConfig),
    onError: (error) => {
      if (!mountedRef.current) {
        return;
      }
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSave: async (snapshot) => enqueueApiConfigPatch((latest) => mergeLlmFieldsIntoConfig(latest, snapshot)),
    resetKey: "onboarding-llm",
  });
  const autoSaveRef = useRef(autoSave);
  autoSaveRef.current = autoSave;

  const flushPendingLlmSave = useCallback(async (): Promise<boolean> => {
    const currentDraft = draftRef.current;
    const latestCached =
      queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config ?? persistedApiConfigRef.current;
    if (!currentDraft || !isLlmDraftComplete(currentDraft)) {
      await saveQueueRef.current.catch(() => undefined);
      const after = queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config;
      return isPersistedLlmConfigured(after ?? undefined);
    }

    const normalizedCached = latestCached ? normalizeProviderBaseUrls(latestCached) : null;
    if (llmConfigKey(currentDraft) !== llmConfigKey(normalizedCached)) {
      if (autoSaveRef.current.phase === "error") {
        autoSaveRef.current.retry();
      } else {
        autoSaveRef.current.flush();
      }
      await saveQueueRef.current.catch(() => undefined);

      const cachedAfterFlush = queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config;
      const normalizedAfterFlush = cachedAfterFlush ? normalizeProviderBaseUrls(cachedAfterFlush) : null;
      if (llmConfigKey(currentDraft) !== llmConfigKey(normalizedAfterFlush)) {
        try {
          await enqueueApiConfigPatch((latest) => mergeLlmFieldsIntoConfig(latest, currentDraft));
        } catch (error) {
          if (mountedRef.current) {
            showToast({
              kind: "error",
              message: error instanceof Error ? error.message : "",
              title: t("onboarding.toastFailed"),
            });
          }
        }
      }
    } else {
      await saveQueueRef.current.catch(() => undefined);
    }

    const finalCached = queryClient.getQueryData<AppConfigResult>(configQueryKey)?.api_config;
    return isPersistedLlmConfigured(finalCached ?? undefined);
  }, [enqueueApiConfigPatch, queryClient, showToast, t]);

  useEffect(() => {
    if (!flushSaveRef) {
      return;
    }
    flushSaveRef.current = flushPendingLlmSave;
    return () => {
      flushSaveRef.current = null;
    };
  }, [flushPendingLlmSave, flushSaveRef]);

  const requestModelList = useCallback(
    async (targetDraft: ApiConfig) => {
      const targetProvider = (targetDraft.llm_provider || "").trim();
      const targetBaseUrl = (targetDraft.llm_base_url ?? "").trim();
      const targetApiKey = activeProviderValue(targetDraft.llm_api_key, targetProvider);
      if (!targetProvider || !targetBaseUrl || (providerRequiresApiKey(targetProvider) && !targetApiKey.trim())) {
        return;
      }

      const fetchKey = llmAutoFetchKey(targetDraft);
      if (!fetchKey || fetchKey === lastAutoFetchKeyRef.current) {
        return;
      }

      lastAutoFetchKeyRef.current = fetchKey;
      const seq = ++modelFetchSeqRef.current;
      if (mountedRef.current) {
        setModelFetchStatus({ kind: "loading" });
      }

      try {
        const result = await fetchLlmModels({
          apiKey: targetApiKey,
          baseUrl: targetBaseUrl,
          provider: targetProvider,
        });
        if (!mountedRef.current || seq !== modelFetchSeqRef.current || fetchKey !== currentFetchKeyRef.current) {
          return;
        }
        setModelOptions(result);
        if (!result.length) {
          setModelFetchStatus({ kind: "empty" });
          return;
        }
        setModelFetchStatus({ count: result.length, kind: "fetched" });
        const firstModelId = result[0]?.id?.trim();
        if (firstModelId && !activeProviderValue(draftRef.current?.llm_model, targetProvider).trim()) {
          updateDraft((current) => {
            if ((current.llm_provider || "").trim() !== targetProvider) {
              return current;
            }
            if (activeProviderValue(current.llm_model, targetProvider).trim()) {
              return current;
            }
            return {
              ...current,
              llm_model: updateProviderValue(current.llm_model, targetProvider, firstModelId),
            };
          });
        }
      } catch (error) {
        if (!mountedRef.current || seq !== modelFetchSeqRef.current || fetchKey !== currentFetchKeyRef.current) {
          return;
        }
        lastAutoFetchKeyRef.current = "";
        setModelFetchStatus({
          detail: error instanceof Error ? error.message : "",
          kind: "error",
        });
      }
    },
    [updateDraft],
  );

  const testMutation = useMutation({
    mutationFn: async (next: ApiConfig) => {
      await flushPendingLlmSave();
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

  const modelFieldHelp = useMemo(() => resolveModelFieldHelp(modelFetchStatus, t), [modelFetchStatus, t]);

  const handleProviderChange = useCallback(
    (nextProvider: string) => {
      const current = draftRef.current;
      if (!current) {
        return;
      }
      const nextBaseUrl =
        activeProviderValue(current.llm_base_urls, nextProvider) || llmDefaultBaseUrls[nextProvider] || "";
      const nextDraft: ApiConfig = {
        ...current,
        llm_base_url: nextBaseUrl,
        llm_base_urls: updateProviderValue(current.llm_base_urls, nextProvider, nextBaseUrl),
        llm_provider: nextProvider,
      };
      modelFetchSeqRef.current += 1;
      currentFetchKeyRef.current = llmAutoFetchKey(nextDraft);
      setModelOptions([]);
      setModelFetchStatus({ kind: "idle" });
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      void requestModelList(nextDraft);
    },
    [requestModelList],
  );

  const handleApplyQuickPreset = useCallback(
    (preset: LlmQuickPreset) => {
      const current = draftRef.current;
      if (!current) {
        return;
      }
      const nextDraft = applyLlmQuickPresetToConfig(current, preset);
      modelFetchSeqRef.current += 1;
      currentFetchKeyRef.current = llmAutoFetchKey(nextDraft);
      setModelOptions([]);
      setModelFetchStatus({ kind: "idle" });
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      void requestModelList(nextDraft);
    },
    [requestModelList],
  );

  const handleFieldBlurWithModelFetch = useCallback(() => {
    if (draftRef.current) {
      void requestModelList(draftRef.current);
    }
    autoSaveRef.current.flush();
  }, [requestModelList]);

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

  const connection: LlmConnectionProps = {
    apiKey,
    autoSaveErrorMessage: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    availableModelOptions,
    baseUrl,
    canSave,
    isConnectionVerified: Boolean(verifiedLlmKey && verifiedLlmKey === currentLlmKey),
    isDirty,
    llmConfigured,
    llmSummary,
    model,
    modelFieldHelp,
    onApiKeyBlur: handleFieldBlurWithModelFetch,
    onApiKeyChange: (nextApiKey) => {
      modelFetchSeqRef.current += 1;
      setModelOptions([]);
      setModelFetchStatus({ kind: "idle" });
      updateDraft((current) => ({
        ...current,
        llm_api_key: updateProviderValue(current.llm_api_key, provider, nextApiKey),
      }));
    },
    onApplyQuickPreset: handleApplyQuickPreset,
    onAutoSaveRetry: autoSave.retry,
    onBaseUrlBlur: handleFieldBlurWithModelFetch,
    onBaseUrlChange: (nextBaseUrl) => {
      modelFetchSeqRef.current += 1;
      setModelOptions([]);
      setModelFetchStatus({ kind: "idle" });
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
    onTestConnection: () => draft && testMutation.mutate(draft),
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
          baseApiConfig={persistedApiConfig}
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
