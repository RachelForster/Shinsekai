import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileImage, Gamepad2, Globe, Plug, Settings, Sparkles } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { backgroundsQueryKey, listBackgrounds } from "../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { configQueryKey, getAppConfig, saveSystemConfig } from "../../entities/config/repository";
import { listPlugins, pluginsQueryKey } from "../../entities/plugin/repository";
import { useOptionalAppState } from "../../shared/app-state/AppState";
import { UI_LANGUAGE_OPTIONS } from "../../shared/constants";
import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import { AlertDialog, Button, GuidedFlow, Select, useToast } from "../../shared/ui";
import { normalizeUiLanguage, type UiLanguage } from "../api-settings/apiSettingsUtils";
import { markOnboardingSeen } from "./onboardingState";
import {
  findInstalledPresetPlugin,
  formatPersistedLlmSummary,
  getAiCharacters,
  isPersistedLlmConfigured,
  splitKeywords,
  type OnboardingStepId,
  type PluginPreset,
} from "./onboardingUtils";
import { ApiSetupPanel } from "./steps/ApiSetupPanel";
import { BackgroundSetupPanel } from "./steps/BackgroundSetupPanel";
import { CharacterSetupPanel } from "./steps/CharacterSetupPanel";
import { CompletionSetupPanel } from "./steps/CompletionSetupPanel";
import { PluginSetupPanel } from "./steps/PluginSetupPanel";
import { StarterStagePreviewModal } from "./preview/StarterStagePreviewModal";
import "./OnboardingPage.css";

export type { OnboardingStepId } from "./onboardingUtils";

function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return (
    value === "api" || value === "plugins" || value === "characters" || value === "backgrounds" || value === "complete"
  );
}

export function OnboardingPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { language, t } = useI18n();
  const appState = useOptionalAppState();

  const requestedStep = isOnboardingStepId((location.state as { activeStep?: unknown } | null)?.activeStep)
    ? (location.state as { activeStep: OnboardingStepId }).activeStep
    : undefined;
  const [activeStep, setActiveStep] = useState<OnboardingStepId>(requestedStep ?? "api");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiDirty, setApiDirty] = useState(false);
  const [pluginsBusy, setPluginsBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBody, setConfirmBody] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const confirmResolver = useRef<((ok: boolean) => void) | null>(null);
  const flushLlmSaveRef = useRef<(() => Promise<boolean>) | null>(null);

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
    if (requestedStep) {
      setActiveStep(requestedStep);
    }
  }, [requestedStep]);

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

  const handleSkipGuide = useCallback(async () => {
    if ((activeStep === "api" && apiBusy) || (activeStep === "plugins" && pluginsBusy)) {
      const ok = await showConfirm(t("onboarding.common.taskInProgressWarning"));
      if (!ok) {
        return;
      }
    }
    markOnboardingSeen();
    navigate("/settings/templates");
  }, [activeStep, apiBusy, navigate, pluginsBusy, showConfirm, t]);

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
      <Button
        className="onboarding-compact-button"
        icon={<Sparkles aria-hidden size={14} />}
        onClick={() => setPreviewOpen(true)}
        variant="default"
      >
        {t("onboarding.actions.previewStage")}
      </Button>
      <Button className="onboarding-compact-button" onClick={() => void handleSkipGuide()} variant="ghost">
        {t("onboarding.actions.skipGuide")}
      </Button>
    </div>
  );

  const steps = useMemo(
    () => [
      {
        accent: "accent" as const,
        badge: "required" as const,
        content: <ApiSetupPanel flushSaveRef={flushLlmSaveRef} onBusyChange={setApiBusy} onDirtyChange={setApiDirty} />,
        icon: <Settings aria-hidden size={18} />,
        id: "api",
        status: llmReady && !apiDirty ? ("complete" as const) : ("pending" as const),
        title: t("onboarding.api.title"),
      },
      {
        accent: "info" as const,
        badge: "optional" as const,
        content: <PluginSetupPanel onBusyChange={setPluginsBusy} />,
        icon: <Plug aria-hidden size={18} />,
        id: "plugins",
        optional: true,
        status: installedRecommendedCount > 0 ? ("complete" as const) : ("pending" as const),
        title: t("onboarding.plugins.title"),
      },
      {
        accent: "success" as const,
        badge: "required" as const,
        content: <CharacterSetupPanel onOpenStagePreview={() => setPreviewOpen(true)} />,
        icon: <Gamepad2 aria-hidden size={18} />,
        id: "characters",
        status: charactersReady ? ("complete" as const) : ("pending" as const),
        title: t("onboarding.characters.title"),
      },
      {
        accent: "warning" as const,
        badge: "optional" as const,
        content: <BackgroundSetupPanel />,
        icon: <FileImage aria-hidden size={18} />,
        id: "backgrounds",
        optional: true,
        status: backgroundsCount > 0 ? ("complete" as const) : ("pending" as const),
        title: t("onboarding.backgrounds.title"),
      },
      {
        accent: "accent" as const,
        badge: "none" as const,
        content: (
          <CompletionSetupPanel
            aiCharacterNames={aiCharacterNames}
            backgroundCount={backgroundsCount}
            installedPluginCount={installedRecommendedCount}
            llmSummary={llmSummary}
            onJumpToStep={setActiveStep}
            onOpenStagePreview={() => setPreviewOpen(true)}
          />
        ),
        icon: <CheckCircle2 aria-hidden size={18} />,
        id: "complete",
        status: "pending" as const,
        title: t("onboarding.complete.title"),
      },
    ],
    [aiCharacterNames, apiDirty, backgroundsCount, charactersReady, installedRecommendedCount, llmReady, llmSummary, t],
  );

  return (
    <>
      <GuidedFlow
        activeId={activeStep}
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
            return showConfirm(t("onboarding.characters.missingWarning"));
          }
          return true;
        }}
        beforeStepChange={(currentStepId) => {
          if (currentStepId === "api") {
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
          if (currentStepId === "plugins" && pluginsBusy) {
            return showConfirm(t("onboarding.common.taskInProgressWarning"));
          }
          return true;
        }}
        finishLabel={t("onboarding.finishLabel")}
        headerExtra={headerExtra}
        nextLabel={t("onboarding.actions.next")}
        onActiveChange={(id) => {
          if (isOnboardingStepId(id)) {
            setActiveStep(id);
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
        title={t("onboarding.title")}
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
      <StarterStagePreviewModal
        onClose={() => setPreviewOpen(false)}
        onConfigureApi={() => {
          setPreviewOpen(false);
          setActiveStep("api");
        }}
        open={previewOpen}
      />
    </>
  );
}
