import { useEffect, useState } from "react";
import { Activity, DownloadCloud, Play, Square } from "lucide-react";

import type { ApiConfig } from "../../entities/config/types";
import { useI18n } from "../../shared/i18n";
import { AsyncButton, Switch, TaskProgress } from "../../shared/ui";
import { PerceptionAdvancedFields } from "./PerceptionAdvancedFields";
import { PerceptionPrivacyFields } from "./PerceptionPrivacyFields";
import {
  formatLocalServerStatus,
  formatProbeStatus,
  perceptionActionLabel,
  perceptionBusyLabel,
  perceptionSetupStatusLabel,
  perceptionTaskLabels,
} from "./perceptionSettingsFormat";
import { usePerceptionSettings } from "./usePerceptionSettings";

interface PerceptionSettingsSectionProps {
  disabled?: boolean;
  draft: ApiConfig;
  id?: string;
  onChange: (draft: ApiConfig) => void;
  savedModel?: string;
  savedUseGguf?: boolean;
}

export function PerceptionSettingsSection({
  disabled = false,
  draft,
  id,
  onChange,
  savedModel,
  savedUseGguf,
}: PerceptionSettingsSectionProps) {
  const { t } = useI18n();
  const {
    handleCopyIngestUrl,
    handleProbe,
    handleStartLocalServer,
    handleStopLocalServer,
    installingDependencyPackage,
    localServer,
    localServerSupported,
    patch,
    preparePerception,
    preparing,
    probeResult,
    probing,
    resolvedIngestUrl,
    serverActionPending,
    setProbeResult,
    setupStatus,
    setupTask,
  } = usePerceptionSettings({ draft, onChange, savedModel, savedUseGguf });
  // The last models the server reported; editing the fields clears the probe, not this list.
  const [serverModels, setServerModels] = useState<readonly string[]>([]);
  useEffect(() => {
    if (probeResult?.models?.length) {
      setServerModels(probeResult.models);
    }
  }, [probeResult]);

  const supportsLocalServer =
    localServerSupported && setupStatus?.status !== "remote_only" && localServer?.state !== "unsupported";
  const isManagedRunning = Boolean(localServer?.managed && localServer.running);
  const isStarting = Boolean(supportsLocalServer && localServer?.state === "starting");
  const probe = isStarting ? null : probeResult;
  const status = probe
    ? formatProbeStatus(probe, t)
    : supportsLocalServer
      ? formatLocalServerStatus(localServer, t)
      : t("api.perception.remoteOnlyStatus");
  const probePassed = probe?.ok && probe.modelPresent !== false && probe.imageTest?.ok !== false;
  const statusTone = probe
    ? probePassed
      ? "running"
      : "failed"
    : supportsLocalServer
      ? localServer?.state
      : "stopped";
  const recentServerLog = localServer?.logs.at(-1);

  return (
    <details className="section schema-section perception-settings page-section-anchor" id={id}>
      <summary className="schema-section__summary">{t("api.perception.title")}</summary>

      <div className="perception-settings__body">
        <div className="perception-settings__service">
          <span className="perception-settings__status" data-tone={statusTone} role="status">
            {status}
          </span>
          <div className="inline-actions">
            {supportsLocalServer ? (
              <>
                <AsyncButton
                  disabled={disabled || isStarting || serverActionPending}
                  icon={<DownloadCloud aria-hidden className="button__icon" />}
                  loading={preparing}
                  onClick={() => void preparePerception()}
                >
                  {preparing
                    ? perceptionBusyLabel(setupTask, t, installingDependencyPackage)
                    : perceptionActionLabel(setupStatus, t)}
                </AsyncButton>
                {isManagedRunning ? (
                  <AsyncButton
                    disabled={disabled || probing || preparing}
                    icon={<Square aria-hidden className="button__icon" />}
                    loading={serverActionPending}
                    onClick={() => void handleStopLocalServer()}
                    variant="danger"
                  >
                    {t("api.perception.stopServer")}
                  </AsyncButton>
                ) : (
                  <AsyncButton
                    disabled={disabled || isStarting || probing || preparing}
                    icon={<Play aria-hidden className="button__icon" />}
                    loading={serverActionPending || isStarting}
                    onClick={() => void handleStartLocalServer()}
                    variant="primary"
                  >
                    {t("api.perception.startServer")}
                  </AsyncButton>
                )}
              </>
            ) : (
              <AsyncButton
                aria-busy={probing}
                disabled={disabled || probing}
                icon={<Activity aria-hidden className="button__icon" />}
                loading={probing}
                onClick={() => void handleProbe(false)}
              >
                {t("api.perception.testConnection")}
              </AsyncButton>
            )}
            <AsyncButton
              aria-busy={probing}
              disabled={disabled || isStarting || serverActionPending || preparing}
              icon={<Activity aria-hidden className="button__icon" />}
              loading={probing}
              onClick={() => void handleProbe(true)}
            >
              {t("api.perception.probeButton")}
            </AsyncButton>
          </div>
        </div>

        {supportsLocalServer ? (
          <div className="field-row" aria-live="polite">
            <span className="field-row__label">{t("api.perception.setupStatus")}</span>
            <span className="field-row__control">
              <span className="memory-settings__status-value">{perceptionSetupStatusLabel(setupStatus, t)}</span>
              {setupTask ? (
                <TaskProgress
                  labels={perceptionTaskLabels(setupTask, t, installingDependencyPackage)}
                  logLimit={0}
                  task={setupTask}
                />
              ) : null}
            </span>
          </div>
        ) : (
          <p className="perception-settings__hint">{t("api.perception.remoteOnlyHint")}</p>
        )}

        <div className="perception-settings__toggles">
          <Switch
            checked={draft.perception_enabled}
            className="perception-settings__toggle"
            disabled={disabled}
            id="perception-enabled"
            onChange={(event) => patch({ perception_enabled: event.currentTarget.checked })}
          >
            {t("api.perception.enabled")}
          </Switch>

          <Switch
            aria-describedby="perception-reflex-enabled-help"
            checked={draft.perception_reflex_enabled}
            className="perception-settings__toggle"
            disabled={disabled}
            id="perception-reflex-enabled"
            onChange={(event) => patch({ perception_reflex_enabled: event.currentTarget.checked })}
          >
            {t("api.perception.reflexEnabled")}
          </Switch>

          <Switch
            checked={draft.perception_proactive_enabled}
            className="perception-settings__toggle"
            disabled={disabled}
            id="perception-proactive-enabled"
            onChange={(event) => patch({ perception_proactive_enabled: event.currentTarget.checked })}
          >
            {t("api.perception.proactiveEnabled")}
          </Switch>

          {supportsLocalServer ? (
            <Switch
              checked={draft.perception_use_gguf}
              className="perception-settings__toggle"
              disabled={disabled || serverActionPending}
              id="perception-use-gguf"
              onChange={(event) => {
                setProbeResult(null);
                patch({ perception_use_gguf: event.currentTarget.checked });
              }}
            >
              {t("api.perception.useGguf")}
            </Switch>
          ) : null}
        </div>
        <p className="perception-settings__hint" id="perception-reflex-enabled-help">
          {t("api.perception.reflexEnabledHelp")}
        </p>
        <p className="perception-settings__hint">{t("api.perception.shareHint")}</p>

        <PerceptionPrivacyFields disabled={disabled} draft={draft} onPatch={patch} />

        <PerceptionAdvancedFields
          disabled={disabled}
          draft={draft}
          fetchModelsPending={probing}
          localServer={localServer}
          localServerSupported={supportsLocalServer}
          modelOptions={serverModels}
          onCopyIngestUrl={handleCopyIngestUrl}
          onFetchModels={() => void handleProbe(false)}
          onPatch={patch}
          onResetProbe={() => setProbeResult(null)}
          recentServerLog={recentServerLog}
          resolvedIngestUrl={resolvedIngestUrl}
        />
      </div>
    </details>
  );
}
