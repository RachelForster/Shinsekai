import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, MessageCircle, PlugZap, UserRound } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { backgroundsQueryKey, listBackgrounds } from "../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { configQueryKey, getAppConfig, saveSystemConfig } from "../../entities/config/repository";
import { listPlugins, pluginsQueryKey } from "../../entities/plugin/repository";
import { useOptionalAppState } from "../../shared/app-state/AppState";
import { UI_LANGUAGE_OPTIONS } from "../../shared/constants";
import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import { useDismissOnBack } from "../../shared/hooks/useDismissOnBack";
import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { getPlatformDevice, onPlatformModeChange } from "../../shared/platform/platform";
import {
  AlertDialog,
  Button,
  EmptyState,
  GuidedFlow,
  QueryErrorState,
  Select,
  useToast,
  type GuidedFlowStep,
} from "../../shared/ui";
import { normalizeUiLanguage, type UiLanguage } from "../api-settings/apiSettingsUtils";
import { MobileLanguageRow } from "./MobileLanguageRow";
import { markOnboardingSeen } from "./onboardingState";
import {
  findInstalledPresetPlugin,
  formatPersistedLlmSummary,
  getAiCharacters,
  isPersistedLlmConfigured,
  splitKeywords,
  type PluginPreset,
} from "./onboardingUtils";
import { ApiSetupPanel } from "./steps/ApiSetupPanel";
import { BackgroundSetupPanel } from "./steps/BackgroundSetupPanel";
import { CharacterSetupPanel } from "./steps/CharacterSetupPanel";
import { CompletionSetupPanel } from "./steps/CompletionSetupPanel";
import { FirstChatPanel } from "./steps/FirstChatPanel";
import { PluginSetupPanel } from "./steps/PluginSetupPanel";
import { createLlmDraftStore, type LlmDraftStore } from "./useLlmConnectionDraft";
import { isOnboardingStepId, useOnboardingSteps, type StepLocationState } from "./useOnboardingSteps";
import "./OnboardingPage.css";
import "./OnboardingMobile.css";

export type { OnboardingStepId } from "./onboardingUtils";

export function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { language, t } = useI18n();
  const appState = useOptionalAppState();
  const isPhone = useIsPhoneViewport();
  const { activeStep, isDetour, openFromSummary, show } = useOnboardingSteps(isPhone);

  const [apiBusy, setApiBusy] = useState(false);
  const [apiDirty, setApiDirty] = useState(false);
  const [pluginsBusy, setPluginsBusy] = useState(false);
  /** Who the first chat is with, and what is said first. Kept here, as the steps come and go. */
  const returned = (useLocation().state as StepLocationState | null)?.firstChat;
  const [picked, setPicked] = useState(returned?.picked ?? "");
  const [sentence, setSentence] = useState(returned?.sentence ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBody, setConfirmBody] = useState("");
  const confirmResolver = useRef<((ok: boolean) => void) | null>(null);
  const flushLlmSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  /** Every device has a connection of its own, and so a draft of its own. It is there again when a lost link is back. */
  const device = useSyncExternalStore(onPlatformModeChange, getPlatformDevice);
  const [llmDraftStores] = useState(() => new Map<string, LlmDraftStore>());
  const llmDraftStore = llmDraftStores.get(device) ?? createLlmDraftStore(device);
  llmDraftStores.set(device, llmDraftStore);

  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const pluginsQuery = useQuery({ queryFn: listPlugins, queryKey: pluginsQueryKey });
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const backgroundsQuery = useQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey });

  const stepLabel = useCallback((current: number, total: number) => t("onboarding.stepLabel", { current, total }), [t]);

  const showConfirm = useCallback((body: string): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolver.current = resolve;
      setConfirmBody(body);
      setConfirmOpen(true);
    });
  }, []);

  const resolveConfirm = useCallback((ok: boolean) => {
    setConfirmOpen(false);
    confirmResolver.current?.(ok);
    confirmResolver.current = null;
  }, []);

  useEffect(() => {
    if (activeStep !== "api") {
      setApiBusy(false);
      setApiDirty(false);
    }
    if (activeStep !== "plugins") {
      setPluginsBusy(false);
    }
  }, [activeStep]);

  const currentLanguage: UiLanguage = normalizeUiLanguage(appState?.state.language ?? language);

  const languageMutation = useMutation({
    mutationFn: async (nextLanguage: UiLanguage) => {
      const baseSystem =
        queryClient.getQueryData<Awaited<ReturnType<typeof getAppConfig>>>(configQueryKey)?.system_config ??
        configQuery.data?.system_config;
      if (!baseSystem) {
        throw new Error(t("system.error.saveFallback"));
      }
      return saveSystemConfig({ ...baseSystem, ui_language: nextLanguage });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("system.error.saveFallback"),
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(saved) {
      queryClient.setQueryData(configQueryKey, (current: typeof configQuery.data) =>
        current ? { ...current, system_config: saved } : current,
      );
      appState?.dispatch({ language: normalizeUiLanguage(saved.ui_language), type: "setLanguage" });
    },
  });

  const llmReady = isPersistedLlmConfigured(configQuery.data?.api_config);
  const llmSummary = formatPersistedLlmSummary(configQuery.data?.api_config);
  const aiCharacters = useMemo(() => getAiCharacters(charactersQuery.data ?? []), [charactersQuery.data]);
  const aiCharacterNames = useMemo(
    () => aiCharacters.map((item) => formatCharacterDisplayName(item, t)),
    [aiCharacters, t],
  );
  const charactersReady = aiCharacters.length > 0;
  const backgroundsCount = (backgroundsQuery.data ?? []).length;

  const pluginPresets = useMemo<PluginPreset[]>(
    () => [
      {
        body: t("onboarding.plugins.heartbeatBody"),
        dependencies: [],
        excludedKeywords: ["browser", "playwright"],
        guide: t("onboarding.plugins.heartbeatGuide"),
        id: "heartbeat",
        keywords: splitKeywords(t("onboarding.plugins.keywords.heartbeat")),
        title: t("onboarding.plugins.heartbeatTitle"),
      },
      {
        body: t("onboarding.plugins.browserBody"),
        dependencies: ["playwright"],
        excludedKeywords: splitKeywords(t("onboarding.plugins.keywords.voiceExclude")),
        guide: t("onboarding.plugins.browserGuide"),
        id: "browser",
        keywords: splitKeywords(t("onboarding.plugins.keywords.browser")),
        title: t("onboarding.plugins.browserTitle"),
      },
    ],
    [t],
  );

  const installedRecommendedCount = useMemo(() => {
    const currentPlugins = pluginsQuery.data ?? [];
    return pluginPresets.filter((preset) => Boolean(findInstalledPresetPlugin(currentPlugins, preset))).length;
  }, [pluginPresets, pluginsQuery.data]);

  const stepBusy = (activeStep === "api" && apiBusy) || (activeStep === "plugins" && pluginsBusy);

  // The phone's back button leaves the step as well, so it asks the same question as the buttons on the page.
  useDismissOnBack(isPhone && stepBusy, () => {
    void showConfirm(t("onboarding.common.taskInProgressWarning")).then((ok) => {
      if (ok) {
        navigate(-1);
      }
    });
  });

  const handleSkipGuide = useCallback(async () => {
    if (stepBusy) {
      const ok = await showConfirm(t("onboarding.common.taskInProgressWarning"));
      if (!ok) {
        return;
      }
    }
    markOnboardingSeen();
    navigate("/settings/templates");
  }, [navigate, showConfirm, stepBusy, t]);

  const closeExtra = async () => {
    if (!stepBusy || (await showConfirm(t("onboarding.common.taskInProgressWarning")))) {
      show("complete");
    }
  };

  const headerExtra = (
    <div className="onboarding-header-tools">
      <div className="onboarding-lang-picker">
        <Globe aria-hidden size={14} />
        <Select
          aria-label={t("onboarding.languageAria")}
          disabled={languageMutation.isPending || !configQuery.data?.system_config}
          onChange={(event) => languageMutation.mutate(normalizeUiLanguage(event.target.value))}
          value={currentLanguage}
        >
          {UI_LANGUAGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <Button className="onboarding-compact-button" onClick={() => void handleSkipGuide()} variant="ghost">
        {t("onboarding.actions.skipGuide")}
      </Button>
    </div>
  );

  /** Without these, the last step cannot tell what is missing. */
  const unloaded = [charactersQuery, configQuery].find((query) => query.isError && !query.data);

  const pluginStep = <PluginSetupPanel firstChat={{ picked, sentence }} onBusyChange={setPluginsBusy} />;
  const backgroundStep = <BackgroundSetupPanel />;
  const apiStep: GuidedFlowStep = {
    content: (
      <ApiSetupPanel
        draftStore={llmDraftStore}
        flushSaveRef={flushLlmSaveRef}
        key={device}
        onBusyChange={setApiBusy}
        onDirtyChange={setApiDirty}
      />
    ),
    id: "api",
    status: llmReady && !apiDirty ? "complete" : "pending",
    title: t("onboarding.quick.api.step"),
  };
  const characterStep: GuidedFlowStep = {
    content: <CharacterSetupPanel onPick={setPicked} picked={picked} />,
    id: "characters",
    status: charactersReady ? "complete" : "pending",
    title: t("onboarding.quick.characters.step"),
  };
  // The phone walks through everything; the wide screen goes straight to the first sentence.
  const steps: GuidedFlowStep[] = isPhone
    ? [
        apiStep,
        { content: pluginStep, id: "plugins", title: t("onboarding.plugins.title") },
        characterStep,
        { content: backgroundStep, id: "backgrounds", title: t("onboarding.backgrounds.title") },
        {
          content: (
            <CompletionSetupPanel
              aiCharacterNames={aiCharacterNames}
              backgroundCount={backgroundsCount}
              installedPluginCount={installedRecommendedCount}
              llmSummary={llmSummary}
              onJumpToStep={openFromSummary}
            />
          ),
          id: "complete",
          title: t("onboarding.complete.title"),
        },
      ]
    : [
        { ...apiStep, badge: "none", icon: <PlugZap aria-hidden size={18} /> },
        { ...characterStep, badge: "none", icon: <UserRound aria-hidden size={18} /> },
        {
          badge: "none",
          content:
            charactersQuery.isPending || configQuery.isPending ? (
              <EmptyState title={t("onboarding.common.loading")} />
            ) : unloaded ? (
              <QueryErrorState
                error={unloaded.error}
                onRetry={() => void unloaded.refetch()}
                retryLabel={t("onboarding.actions.retry")}
                title={t("onboarding.toastFailed")}
              />
            ) : (
              <FirstChatPanel
                aiReady={llmReady}
                backgroundCount={backgroundsCount}
                characters={charactersQuery.data ?? []}
                installedPluginCount={installedRecommendedCount}
                onJumpToStep={openFromSummary}
                onPick={setPicked}
                onSentenceChange={setSentence}
                picked={picked}
                sentence={sentence}
              />
            ),
          icon: <MessageCircle aria-hidden size={18} />,
          id: "complete",
          ownsPrimaryAction: true,
          status: "pending",
          title: t("onboarding.quick.first.step"),
        },
      ];
  /** Extras of the wide screen's last step. */
  const extra = !isPhone && (activeStep === "plugins" || activeStep === "backgrounds") ? activeStep : null;

  return (
    <>
      <GuidedFlow
        activeId={extra ? "complete" : activeStep}
        aside={
          extra
            ? {
                closeLabel: t("onboarding.quick.first.back"),
                content: extra === "plugins" ? pluginStep : backgroundStep,
                onClose: () => void closeExtra(),
              }
            : undefined
        }
        backLabel={t("onboarding.actions.previous")}
        beforeNext={async (stepId) => {
          if (stepId === "api") {
            const flushed = await flushLlmSaveRef.current?.();
            const latestApiConfig =
              queryClient.getQueryData<Awaited<ReturnType<typeof getAppConfig>>>(configQueryKey)?.api_config;
            if (!(flushed || isPersistedLlmConfigured(latestApiConfig))) {
              return showConfirm(t("onboarding.api.unsavedWarning"));
            }
            return true;
          }
          if (stepId === "characters" && !charactersReady) {
            return showConfirm(t("onboarding.mobile.characters.missingWarning"));
          }
          return true;
        }}
        beforeStepChange={() => {
          if (activeStep === "api") {
            if (apiDirty) {
              return (async () => {
                await flushLlmSaveRef.current?.();
                return apiBusy ? showConfirm(t("onboarding.common.taskInProgressWarning")) : true;
              })();
            }
            if (apiBusy) {
              return showConfirm(t("onboarding.common.taskInProgressWarning"));
            }
            return true;
          }
          if (activeStep === "plugins" && pluginsBusy) {
            return showConfirm(t("onboarding.common.taskInProgressWarning"));
          }
          return true;
        }}
        finishLabel={t(isPhone ? "onboarding.mobile.finish" : "onboarding.quick.first.later")}
        headerExtra={headerExtra}
        mobile={{
          action:
            activeStep === "complete" ? null : (
              <button className="onboarding-mobile-skip" onClick={() => void handleSkipGuide()} type="button">
                {t("onboarding.mobile.skip")}
              </button>
            ),
          hideBack: isDetour,
          lead:
            activeStep === "api" ? (
              <MobileLanguageRow
                disabled={languageMutation.isPending || !configQuery.data?.system_config}
                onChange={(nextLanguage) => languageMutation.mutate(nextLanguage)}
                value={currentLanguage}
              />
            ) : null,
        }}
        nextLabel={t(isDetour ? "onboarding.mobile.backToSummary" : "onboarding.actions.next")}
        onActiveChange={(id) => {
          if (isOnboardingStepId(id)) {
            show(id);
          }
        }}
        onFinish={() => {
          markOnboardingSeen();
          navigate("/settings/templates");
        }}
        optionalLabel={t("onboarding.optionalLabel")}
        requiredLabel={t("onboarding.requiredLabel")}
        stepLabel={stepLabel}
        steps={steps}
        title={t(isPhone ? "onboarding.title" : "onboarding.quick.title")}
      />
      <AlertDialog
        body={confirmBody}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("common.confirm")}
        onCancel={() => resolveConfirm(false)}
        onConfirm={() => resolveConfirm(true)}
        open={confirmOpen}
        title={t("common.confirm")}
      />
    </>
  );
}
