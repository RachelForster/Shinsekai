import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, DownloadCloud, RotateCcw } from "lucide-react";

import { cancelTtsBundleDownload, downloadTtsBundle } from "../../../entities/config/repository";
import type { ApiConfig } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import type {
  TaskSnapshot,
  TtsBundleDownloadResult,
  TtsBundleKind,
  TtsBundleRecommendation,
  TtsGpuInfo,
} from "../../../shared/platform/types";
import { AsyncButton, Button, Select, TaskProgress, useToast } from "../../../shared/ui";
import { isTaskCancelledError, isTaskRunning } from "../../api-settings/apiSettingsUtils";
import { formatTtsBundleFailure } from "../../api-settings/controllers/apiSettingsValidation";
import { OnboardingTaskPanel } from "../OnboardingPanelLayout";
import { formatConfiguredTtsProviderLabel } from "../onboardingUtils";

interface VoiceBundleCardProps {
  baseApiConfig: ApiConfig;
  defaultOpen: boolean;
  isBundledQwen3TtsReady: boolean;
  onBusyChange?: (busy: boolean) => void;
  onRetryRecommendation: () => void;
  onSaveTtsBundle: (result: TtsBundleDownloadResult) => Promise<ApiConfig>;
  recommendation?: TtsBundleRecommendation;
  recommendationError: boolean;
  recommendationLoading: boolean;
}

function formatGpuLabel(gpu: TtsGpuInfo, unknownGpuLabel: string, unknownMemoryLabel: string): string {
  const vendor = String(gpu.vendor || "").trim();
  const device = String(gpu.device || "").trim();
  const name =
    vendor && device && !device.toLowerCase().includes(vendor.toLowerCase()) ? `${vendor} ${device}` : device || vendor;
  const cleanName = name.replace(/\s+/g, " ").trim() || unknownGpuLabel;
  const vram = gpu.vram_gb != null && gpu.vram_gb !== "" ? Number(gpu.vram_gb) : NaN;
  const memory =
    Number.isFinite(vram) && vram > 0 ? `${Number.isInteger(vram) ? vram : vram.toFixed(1)} GB` : unknownMemoryLabel;
  return `${cleanName} / ${memory}`;
}

export function VoiceBundleCard({
  baseApiConfig,
  defaultOpen,
  isBundledQwen3TtsReady,
  onBusyChange,
  onRetryRecommendation,
  onSaveTtsBundle,
  recommendation,
  recommendationError,
  recommendationLoading,
}: VoiceBundleCardProps) {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [selectedKind, setSelectedKind] = useState<TtsBundleKind>("genie");
  const [kindTouched, setKindTouched] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [ttsBundleTask, setTtsBundleTask] = useState<TaskSnapshot<TtsBundleDownloadResult> | null>(null);

  const saveTtsMutation = useMutation({
    mutationFn: (result: TtsBundleDownloadResult) => onSaveTtsBundle(result),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess() {
      showToast({
        kind: "success",
        message: t("onboarding.api.bundleDone"),
        title: t("onboarding.api.voiceTitle"),
      });
    },
  });

  const downloadMutation = useMutation({
    mutationFn: (kind: TtsBundleKind) => downloadTtsBundle({ kind }, { onTaskUpdate: setTtsBundleTask }),
    onMutate() {
      setBundleError(null);
      setTtsBundleTask(null);
    },
    onError(error) {
      if (isTaskCancelledError(error)) {
        return;
      }
      const message = formatTtsBundleFailure(error, t);
      setBundleError(message);
      showToast({
        kind: "error",
        message,
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(result) {
      setBundleError(null);
      saveTtsMutation.mutate(result);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => {
      if (!ttsBundleTask?.id) {
        throw new Error(t("api.tts.bundleCancelUnavailable"));
      }
      return cancelTtsBundleDownload(ttsBundleTask.id);
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("api.tts.bundleCancelFailed"),
        title: t("api.tts.bundleTitle"),
      });
    },
    onSuccess(task) {
      setTtsBundleTask(task);
      showToast({
        kind: "success",
        title: task.status === "cancelled" ? t("api.tts.bundleCancelled") : t("api.tts.bundleCancelRequested"),
      });
    },
  });

  useEffect(() => {
    const recommended = recommendation?.kind;
    if (!recommended || kindTouched || downloadMutation.isPending) {
      return;
    }
    setSelectedKind(recommended);
  }, [downloadMutation.isPending, kindTouched, recommendation?.kind]);

  const busy = downloadMutation.isPending || saveTtsMutation.isPending;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const bundleLabels: Record<TtsBundleKind, string> = {
    genie: t("api.tts.bundleGenie"),
    gptso: t("api.tts.bundleGptSovits"),
    gptso50: t("api.tts.bundleGptSovits50"),
  };

  const gpuLabels = recommendation?.gpus.length
    ? recommendation.gpus.map((gpu) =>
        formatGpuLabel(gpu, t("api.tts.bundleUnknownGpu"), t("api.tts.bundleGpuMemoryUnknown")),
      )
    : [];
  const canCancel = downloadMutation.isPending && isTaskRunning(ttsBundleTask) && !ttsBundleTask?.cancelRequested;
  const configuredVoiceProvider = formatConfiguredTtsProviderLabel(baseApiConfig);
  const statusBadge = isBundledQwen3TtsReady
    ? t("onboarding.api.voiceBundledBadge")
    : configuredVoiceProvider
      ? t("onboarding.api.voiceConfiguredBadge", { provider: configuredVoiceProvider })
      : undefined;

  return (
    <OnboardingTaskPanel
      defaultOpen={defaultOpen}
      description={t(
        isBundledQwen3TtsReady ? "onboarding.api.voiceBundledDescription" : "onboarding.api.voiceDescription",
      )}
      statusBadge={statusBadge}
      title={t("onboarding.api.voiceTitle")}
    >
      {isBundledQwen3TtsReady ? (
        <div className="onboarding-inline-status">
          <CheckCircle2 aria-hidden size={15} />
          <span>{t("onboarding.api.voiceBundledHint")}</span>
        </div>
      ) : (
        <>
          {configuredVoiceProvider ? (
            <div className="onboarding-inline-status">
              <CheckCircle2 aria-hidden size={15} />
              <span>{t("onboarding.api.voiceConfiguredHint", { provider: configuredVoiceProvider })}</span>
            </div>
          ) : null}
          <p className="onboarding-card-intro">{t("onboarding.api.bundleHint")}</p>
        </>
      )}

      <div className="onboarding-voice-meta" aria-live="polite">
        <div className="onboarding-voice-meta__row">
          <span>{t("api.tts.bundlePlatform")}</span>
          <strong>{recommendation?.platform || t("api.tts.bundleRecommendDetecting")}</strong>
        </div>
        <div className="onboarding-voice-meta__row">
          <span>{t("api.tts.bundleDetectedGpu")}</span>
          <strong>
            {recommendationLoading
              ? t("api.tts.bundleRecommendDetecting")
              : recommendationError
                ? t("api.tts.bundleRecommendFailed")
                : gpuLabels.length
                  ? gpuLabels.join(" · ")
                  : t("api.tts.bundleRecommendNoGpu")}
          </strong>
        </div>
        <div className="onboarding-voice-meta__row">
          <span>{t("api.tts.bundleRecommended")}</span>
          <strong>{recommendation ? bundleLabels[recommendation.kind] : bundleLabels[selectedKind]}</strong>
        </div>
      </div>

      {recommendationError && !recommendationLoading ? (
        <div className="onboarding-inline-warning" role="alert">
          <span>{t("api.tts.bundleRecommendFailed")}</span>
          <Button
            className="onboarding-compact-button"
            icon={<RotateCcw aria-hidden size={14} />}
            onClick={onRetryRecommendation}
            variant="ghost"
          >
            {t("onboarding.actions.retry")}
          </Button>
        </div>
      ) : null}

      <div className="onboarding-voice-controls">
        <label className="onboarding-field">
          <span className="onboarding-field__label">{t("api.tts.bundlePick")}</span>
          <Select
            disabled={busy}
            onChange={(event) => {
              setKindTouched(true);
              setSelectedKind(event.target.value as TtsBundleKind);
            }}
            value={selectedKind}
          >
            <option value="genie">{t("api.tts.bundleGenie")}</option>
            <option value="gptso">{t("api.tts.bundleGptSovits")}</option>
            <option value="gptso50">{t("api.tts.bundleGptSovits50")}</option>
          </Select>
          <span className="onboarding-field__muted-help">{t("api.tts.bundleManualPick")}</span>
        </label>

        <div className="onboarding-panel-inline-actions">
          {canCancel ? (
            <AsyncButton loading={cancelMutation.isPending} onClick={() => cancelMutation.mutate()} variant="danger">
              {t("api.tts.bundleCancel")}
            </AsyncButton>
          ) : null}
          <AsyncButton
            disabled={recommendationLoading || busy}
            icon={<DownloadCloud aria-hidden size={16} />}
            loading={busy || recommendationLoading}
            onClick={() => downloadMutation.mutate(selectedKind)}
            variant="primary"
          >
            {t("onboarding.api.bundleButton")}
          </AsyncButton>
        </div>
      </div>

      {bundleError ? (
        <div className="onboarding-inline-error" role="alert">
          {bundleError}
        </div>
      ) : null}

      <TaskProgress logLimit={0} task={ttsBundleTask} />
    </OnboardingTaskPanel>
  );
}
