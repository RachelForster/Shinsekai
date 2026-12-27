import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Laptop } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";

import { configQueryKey, getAppConfig, saveSystemConfig } from "../../entities/config/repository";
import { ApiUsageDialog } from "../../features/api-usage/ApiUsageDialog";
import { normalizeUiLanguage, type UiLanguage } from "../../features/api-settings/apiSettingsUtils";
import { RuntimeModeDialog } from "../../features/runtime-mode/RuntimeModeDialog";
import { useOptionalAppState } from "../../shared/app-state/AppState";
import { UI_LANGUAGE_OPTIONS } from "../../shared/constants";
import { useAppShellOutletContext } from "../../shared/hooks/useAppShellOutletContext";
import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n, type MessageKey } from "../../shared/i18n";
import {
  canConnectRemotePc,
  getRemoteBridgeConfig,
  isDesktopOnlyFeaturesHidden,
} from "../../shared/platform/runtimeTarget";
import { useColorSchemeChoice } from "../../shared/theme/useColorScheme";
import {
  APPEARANCE_LABEL_KEYS,
  AppearancePicker,
  BottomSheet,
  BottomSheetAction,
  useOptionalToast,
} from "../../shared/ui";
import { resolveMobileServiceStatuses, type ServiceStatus } from "./mobileSettingsStatus";
import { useAppUpdateInfo } from "./useAppUpdateInfo";
import { useRemotePcStatus, type RemotePcStatus } from "./useRemotePcStatus";
import "./MobileSettingsHub.css";

const CONNECT_STATUS_KEYS = {
  connected: "settingsHub.connect.connected",
  connecting: "settingsHub.connect.connecting",
  offline: "settingsHub.connect.offline",
  unpaired: "settingsHub.connect.idle",
} as const satisfies Record<RemotePcStatus, MessageKey>;

interface HubRowProps {
  label: string;
  onClick?: () => void;
  status?: ServiceStatus | null;
  to?: string;
}

/** One 56 px row: a label, an optional status at the right, and a chevron. A link when it has `to`. */
function HubRow({ label, onClick, status, to }: HubRowProps) {
  const content = (
    <>
      <span className="settings-hub__row-label">{label}</span>
      {status ? (
        <span
          className={
            status.attention
              ? "settings-hub__row-status settings-hub__row-status--attention"
              : "settings-hub__row-status"
          }
        >
          {status.text}
        </span>
      ) : null}
      <ChevronRight aria-hidden className="settings-hub__row-chevron" />
    </>
  );
  return to ? (
    <Link className="settings-hub__row" to={to}>
      {content}
    </Link>
  ) : (
    <button className="settings-hub__row" onClick={onClick} type="button">
      {content}
    </button>
  );
}

function HubGroup({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="settings-hub__group">
      <h2 className="settings-hub__group-title">{title}</h2>
      <div className="settings-hub__card">{children}</div>
    </section>
  );
}

/** The phone's Settings tab: every settings page and tool, grouped, one tap away. */
export function MobileSettingsHub() {
  const { language, t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const location = useLocation();
  const shell = useAppShellOutletContext();
  const appState = useOptionalAppState();
  const queryClient = useQueryClient();
  const { showToast } = useOptionalToast();

  const [runtimeDialogOpen, setRuntimeDialogOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [languageSheetOpen, setLanguageSheetOpen] = useState(false);
  const [appearanceSheetOpen, setAppearanceSheetOpen] = useState(false);
  const appearance = useColorSchemeChoice();

  const configQuery = useQuery({ enabled: isPhone, queryFn: getAppConfig, queryKey: configQueryKey });
  const remotePcStatus = useRemotePcStatus(configQuery);
  const versionQuery = useAppUpdateInfo();
  const version = versionQuery.data?.version?.trim() ?? "";
  const config = configQuery.data;
  const statuses = useMemo(
    () => (config ? resolveMobileServiceStatuses(config.api_config, config.system_config, t) : null),
    [config, t],
  );

  const languageMutation = useMutation({
    mutationFn: async (next: UiLanguage) => {
      const baseSystem =
        queryClient.getQueryData<Awaited<ReturnType<typeof getAppConfig>>>(configQueryKey)?.system_config ??
        configQuery.data?.system_config;
      if (!baseSystem) {
        throw new Error(t("system.error.saveFallback"));
      }
      return saveSystemConfig({ ...baseSystem, ui_language: next });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("system.error.saveFallback"),
        title: t("common.operationFailed"),
      });
    },
    onSuccess(saved) {
      queryClient.setQueryData(configQueryKey, (current: typeof configQuery.data) =>
        current ? { ...current, system_config: saved } : current,
      );
      appState?.dispatch({ language: normalizeUiLanguage(saved.ui_language), type: "setLanguage" });
    },
  });

  if (!isPhone) {
    // A wide screen has the sidebar for all of this. The state keeps an open assistant open when the phone is turned.
    return <Navigate replace state={location.state} to="/settings/api" />;
  }

  const paired = remotePcStatus !== "unpaired";
  const link = getRemoteBridgeConfig();
  const pcName = paired && link.transportType === "iroh" ? link.pcName?.trim() : "";
  // The pages and sections that need the PC's backend are offered only while it is connected, as in the sidebar.
  const pcOnlyHidden = isDesktopOnlyFeaturesHidden();
  const currentLanguage = normalizeUiLanguage(language);
  const languageLabel = UI_LANGUAGE_OPTIONS.find((option) => option.value === currentLanguage)?.label ?? "";

  return (
    <div className="page settings-hub">
      {canConnectRemotePc() ? (
        <section className="settings-hub__connect" data-status={remotePcStatus}>
          <span aria-hidden className="settings-hub__connect-icon">
            <Laptop />
          </span>
          <span className="settings-hub__connect-text">
            <strong className="settings-hub__connect-title">{pcName || t("settingsHub.connect.title")}</strong>
            <span className="settings-hub__connect-status">{t(CONNECT_STATUS_KEYS[remotePcStatus])}</span>
          </span>
          <button
            className={
              paired
                ? "settings-hub__connect-button settings-hub__connect-button--tonal"
                : "settings-hub__connect-button"
            }
            onClick={() => setRuntimeDialogOpen(true)}
            type="button"
          >
            {t(paired ? "settingsHub.connect.manage" : "settingsHub.connect.action")}
          </button>
        </section>
      ) : null}

      <HubGroup title={t("settingsHub.group.ai")}>
        <HubRow label={t("settingsHub.ai.llm")} status={statuses?.llm} to="/settings/api?section=api-llm" />
        <HubRow label={t("settingsHub.ai.tts")} status={statuses?.tts} to="/settings/api?section=api-tts" />
        {pcOnlyHidden ? null : (
          <>
            <HubRow label={t("settingsHub.ai.asr")} status={statuses?.asr} to="/settings/api?section=api-asr" />
            <HubRow label={t("settingsHub.ai.t2i")} status={statuses?.t2i} to="/settings/api?section=api-t2i" />
          </>
        )}
        <HubRow label={t("settingsHub.ai.all")} to="/settings/api" />
      </HubGroup>

      <HubGroup title={t("settingsHub.group.interface")}>
        <HubRow
          label={t("settingsHub.language")}
          onClick={() => setLanguageSheetOpen(true)}
          status={{ attention: false, text: languageLabel }}
        />
        <HubRow
          label={t("appearance.title")}
          onClick={() => setAppearanceSheetOpen(true)}
          status={{ attention: false, text: t(APPEARANCE_LABEL_KEYS[appearance]) }}
        />
        <HubRow label={t("system.title")} to="/settings/system" />
      </HubGroup>

      {pcOnlyHidden ? null : (
        <HubGroup title={t("settingsHub.group.extensions")}>
          {shell ? <HubRow label={t("nav.assistant")} onClick={shell.openAssistant} /> : null}
          <HubRow label={t("settingsHub.taskAssistant")} to="/settings/system?section=system-agent-folders" />
          <HubRow label={t("settingsHub.plugins")} to="/settings/plugins" />
          <HubRow label={t("nav.tools")} to="/settings/tools" />
          <HubRow label={t("nav.musicCover")} to="/settings/music-cover" />
        </HubGroup>
      )}

      <HubGroup title={t("settingsHub.group.other")}>
        <HubRow label={t("settingsHub.usage")} onClick={() => setUsageOpen(true)} />
        {pcOnlyHidden ? null : (
          <>
            <HubRow label={t("nav.logs")} to="/settings/logs" />
            <HubRow label={t("nav.onboarding")} to="/settings/onboarding" />
          </>
        )}
        {version ? (
          <div className="settings-hub__row settings-hub__row--static">
            <span className="settings-hub__row-label">{t("settingsHub.version")}</span>
            <span className="settings-hub__row-status">{version}</span>
          </div>
        ) : null}
      </HubGroup>

      <BottomSheet
        closeLabel={t("settingsHub.closeSheet")}
        onClose={() => setLanguageSheetOpen(false)}
        open={languageSheetOpen}
        title={t("settingsHub.languageSheet")}
      >
        {UI_LANGUAGE_OPTIONS.map((option) => (
          <BottomSheetAction
            disabled={languageMutation.isPending}
            icon={option.value === currentLanguage ? <Check /> : <span />}
            key={option.value}
            label={option.label}
            onClick={() => {
              setLanguageSheetOpen(false);
              if (option.value !== currentLanguage) {
                languageMutation.mutate(option.value);
              }
            }}
            selected={option.value === currentLanguage}
          />
        ))}
      </BottomSheet>
      <BottomSheet
        className="settings-hub__appearance"
        closeLabel={t("settingsHub.closeSheet")}
        onClose={() => setAppearanceSheetOpen(false)}
        open={appearanceSheetOpen}
        title={t("appearance.title")}
      >
        <AppearancePicker />
      </BottomSheet>
      <ApiUsageDialog onClose={() => setUsageOpen(false)} open={usageOpen} />
      {runtimeDialogOpen ? (
        <RuntimeModeDialog onClose={() => setRuntimeDialogOpen(false)} open={runtimeDialogOpen} />
      ) : null}
    </div>
  );
}
