import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CheckSquare, DownloadCloud, Info, Settings, Square } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { installMissingRuntimeDependency } from "../../../entities/chat/repository";
import {
  installPlugin,
  listPluginCatalog,
  listPlugins,
  pluginCatalogQueryKey,
  pluginsQueryKey,
} from "../../../entities/plugin/repository";
import type { PluginManifest } from "../../../entities/plugin/types";
import {
  desktopRestartErrorMessage,
  isTauriDesktop,
  writeDesktopRestartDebugLog,
} from "../../../shared/desktop/desktopApi";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../../shared/i18n";
import type { RuntimeDependencyInstallResult, TaskSnapshot } from "../../../shared/platform/types";
import { Button, EmptyState, QueryErrorState, TaskProgress, useToast } from "../../../shared/ui";
import { catalogInstallSource } from "../../plugin-manager/pluginUtils";
import { reloadPluginService } from "../../plugin-manager/pluginReload";
import { OnboardingPanelLayout } from "../OnboardingPanelLayout";
import {
  findInstalledPresetPlugin,
  findPluginMatch,
  findReloadedPlugin,
  pluginHasConfig,
  pluginTitle,
  splitKeywords,
  type PluginPreset,
  type PluginPresetId,
} from "../onboardingUtils";
import type { StepLocationState } from "../useOnboardingSteps";
import "./PluginSetupPanel.css";

interface PluginSetupPanelProps {
  /** Comes back with the user from a plugin's settings. */
  firstChat?: StepLocationState["firstChat"];
  onBusyChange?: (busy: boolean) => void;
}

type PluginReloadStatus = "idle" | "reloading" | "done" | "done-no-reload" | "failed";

export function PluginSetupPanel({ firstChat, onBusyChange }: PluginSetupPanelProps) {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [deselectedIds, setDeselectedIds] = useState<PluginPresetId[]>([]);
  const [dependencyTask, setDependencyTask] = useState<TaskSnapshot<RuntimeDependencyInstallResult> | null>(null);
  const [installTask, setInstallTask] = useState<TaskSnapshot<PluginManifest> | null>(null);
  const [installedPlugins, setInstalledPlugins] = useState<Partial<Record<PluginPresetId, PluginManifest>>>({});
  const [reloadError, setReloadError] = useState("");
  const [reloadStatus, setReloadStatus] = useState<PluginReloadStatus>("idle");

  const catalogQuery = useQuery({
    queryFn: listPluginCatalog,
    queryKey: pluginCatalogQueryKey,
    staleTime: 300_000,
  });
  const pluginsQuery = useQuery({
    queryFn: listPlugins,
    queryKey: pluginsQueryKey,
    staleTime: 30_000,
  });

  const presets = useMemo<PluginPreset[]>(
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

  const catalog = catalogQuery.data ?? [];
  const currentPlugins = pluginsQuery.data ?? [];

  const resolvedPresets = useMemo(
    () =>
      presets.map((preset) => {
        const installedPlugin = installedPlugins[preset.id] ?? findInstalledPresetPlugin(currentPlugins, preset);
        const matchedCatalog = findPluginMatch(catalog, preset);
        const installable = !installedPlugin && Boolean(matchedCatalog);
        const selected = installable && !deselectedIds.includes(preset.id);
        return { installedPlugin, installable, matchedCatalog, preset, selected };
      }),
    [catalog, currentPlugins, deselectedIds, installedPlugins, presets],
  );

  const selectedPresets = resolvedPresets.filter((item) => item.selected).map((item) => item.preset);
  const allInstalled = resolvedPresets.every((item) => Boolean(item.installedPlugin));
  const anyInstalled = resolvedPresets.some((item) => Boolean(item.installedPlugin));

  const installMutation = useMutation({
    mutationFn: async () => {
      const installed: Partial<Record<PluginPresetId, PluginManifest>> = {};
      const modules = Array.from(new Set(selectedPresets.flatMap((preset) => preset.dependencies)));
      for (const moduleName of modules) {
        await installMissingRuntimeDependency({ moduleName }, { onTaskUpdate: setDependencyTask });
      }
      for (const preset of selectedPresets) {
        const plugin = findPluginMatch(catalog, preset);
        const source = plugin ? catalogInstallSource(plugin) : "";
        if (!source) {
          continue;
        }
        installed[preset.id] = await installPlugin(source, { onTaskUpdate: setInstallTask });
      }
      if (Object.keys(installed).length) {
        setInstalledPlugins((prev) => ({ ...prev, ...installed }));
        const desktop = isTauriDesktop();
        if (desktop) {
          setReloadStatus("reloading");
          try {
            await reloadPluginService(queryClient);
          } catch (error) {
            const message = desktopRestartErrorMessage(error);
            setReloadStatus("failed");
            setReloadError(message);
            await writeDesktopRestartDebugLog(`Onboarding plugin reload catch: ${message}`);
            throw error;
          }
          setReloadStatus("done");
        } else {
          setReloadStatus("done-no-reload");
        }
        const reloadedPlugins = await queryClient.fetchQuery({ queryFn: listPlugins, queryKey: pluginsQueryKey });
        const refreshed = Object.fromEntries(
          Object.entries(installed).map(([presetId, plugin]) => [
            presetId,
            findReloadedPlugin(plugin, reloadedPlugins) ?? plugin,
          ]),
        ) as Partial<Record<PluginPresetId, PluginManifest>>;
        setInstalledPlugins((prev) => ({ ...prev, ...refreshed }));
      }
    },
    onMutate() {
      setDependencyTask(null);
      setInstallTask(null);
      setReloadError("");
      setReloadStatus("idle");
    },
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
        title: isTauriDesktop() ? t("onboarding.plugins.installDone") : t("onboarding.plugins.installDoneNoReload"),
      });
      void queryClient.invalidateQueries({ queryKey: pluginsQueryKey });
      void queryClient.invalidateQueries({ queryKey: pluginCatalogQueryKey });
    },
  });

  useEffect(() => {
    onBusyChange?.(installMutation.isPending || reloadStatus === "reloading");
  }, [installMutation.isPending, onBusyChange, reloadStatus]);

  const toggleSelected = (id: PluginPresetId) => {
    setDeselectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  let content;
  if (catalogQuery.isLoading || pluginsQuery.isLoading) {
    content = <EmptyState title={t("onboarding.plugins.loading")} />;
  } else if (catalogQuery.isError || pluginsQuery.isError) {
    content = (
      <QueryErrorState
        error={catalogQuery.error ?? pluginsQuery.error}
        onRetry={() => {
          void catalogQuery.refetch();
          void pluginsQuery.refetch();
        }}
        retryLabel={t("onboarding.actions.retry")}
        title={t("onboarding.toastFailed")}
      />
    );
  } else {
    content = (
      <div className="onboarding-plugin-stack">
        <div className="onboarding-resource-note onboarding-resource-note--soft">
          <Info aria-hidden size={18} />
          <span>{t(isPhone ? "onboarding.mobile.plugins.more" : "onboarding.plugins.marketplaceHint")}</span>
        </div>

        <div className="onboarding-plugin-choice-grid">
          {resolvedPresets.map(({ installedPlugin, installable, matchedCatalog, preset, selected }) => {
            const hasConfig = pluginHasConfig(installedPlugin);
            const canConfigure = Boolean(
              installedPlugin && hasConfig && (reloadStatus === "done" || installedPlugin.loaded !== false),
            );
            const status = installedPlugin
              ? hasConfig
                ? t("onboarding.plugins.configReady")
                : t("onboarding.plugins.installedNoConfig")
              : matchedCatalog
                ? pluginTitle(matchedCatalog)
                : t("onboarding.plugins.noMatch");

            const cardBody = (
              <>
                <span className="onboarding-plugin-choice__mark">
                  {installedPlugin ? (
                    <CheckCircle2 aria-hidden size={18} />
                  ) : selected ? (
                    <CheckSquare aria-hidden size={18} />
                  ) : (
                    <Square aria-hidden size={18} />
                  )}
                </span>
                <span className="onboarding-plugin-choice__body">
                  <span className="onboarding-plugin-choice__title-row">
                    <strong>{preset.title}</strong>
                    {installedPlugin ? (
                      <span className="onboarding-plugin-choice__badge" data-variant="installed">
                        {t("onboarding.plugins.installedBadge")}
                      </span>
                    ) : preset.dependencies.length ? (
                      <span className="onboarding-plugin-choice__badge" data-variant="dependency">
                        {t("onboarding.plugins.dependencyBadge")}
                      </span>
                    ) : null}
                  </span>
                  <span>{preset.body}</span>
                  <em>{status}</em>
                  {installedPlugin ? <small>{preset.guide}</small> : null}
                </span>
              </>
            );

            return (
              <article
                className="onboarding-plugin-choice"
                data-installed={installedPlugin ? "true" : undefined}
                data-selected={selected ? "true" : undefined}
                key={preset.id}
              >
                {installedPlugin ? (
                  <div className="onboarding-plugin-choice__static">{cardBody}</div>
                ) : (
                  <button
                    aria-pressed={selected}
                    className="onboarding-plugin-choice__select"
                    disabled={installMutation.isPending || !installable}
                    onClick={() => toggleSelected(preset.id)}
                    type="button"
                  >
                    {cardBody}
                  </button>
                )}
                {installedPlugin && canConfigure ? (
                  <Button
                    className="onboarding-plugin-choice__configure"
                    icon={<Settings aria-hidden size={15} />}
                    onClick={() =>
                      navigate("/settings/plugins", {
                        state: {
                          pluginId: installedPlugin.id,
                          returnTo: {
                            hash: location.hash,
                            pathname: location.pathname,
                            search: location.search,
                            state: { activeStep: "plugins", firstChat } satisfies StepLocationState,
                          },
                        },
                      })
                    }
                    variant="ghost"
                  >
                    {t("onboarding.plugins.configure")}
                  </Button>
                ) : null}
              </article>
            );
          })}
        </div>

        {allInstalled ? (
          <div className="onboarding-inline-status">
            <CheckCircle2 aria-hidden size={16} />
            <span>{t("onboarding.plugins.allInstalledHint")}</span>
          </div>
        ) : (
          <div className="onboarding-plugin-install-bar">
            <span>{t("onboarding.plugins.selectedCount", { count: selectedPresets.length })}</span>
            <Button
              disabled={!selectedPresets.length || installMutation.isPending}
              icon={<DownloadCloud aria-hidden size={16} />}
              loading={installMutation.isPending}
              onClick={() => installMutation.mutate()}
              variant="primary"
            >
              {t("onboarding.plugins.installSelected", { count: selectedPresets.length })}
            </Button>
          </div>
        )}

        {installMutation.isPending || reloadStatus !== "idle" ? (
          <div className="onboarding-plugin-install-status" data-state={reloadStatus}>
            {reloadStatus === "reloading"
              ? t("onboarding.plugins.reloadPending")
              : reloadStatus === "done"
                ? t("onboarding.plugins.installDone")
                : reloadStatus === "done-no-reload"
                  ? t("onboarding.plugins.installDoneNoReload")
                  : reloadStatus === "failed"
                    ? reloadError
                      ? t("onboarding.plugins.reloadFailedDetail", { detail: reloadError })
                      : t("onboarding.plugins.reloadFailed")
                    : t("onboarding.plugins.installPending")}
          </div>
        ) : null}

        <TaskProgress task={dependencyTask} />
        <TaskProgress task={installTask} />
      </div>
    );
  }

  return (
    <OnboardingPanelLayout
      description={t(isPhone ? "onboarding.mobile.plugins.description" : "onboarding.plugins.description")}
      done={anyInstalled}
      title={t("onboarding.plugins.title")}
    >
      {content}
    </OnboardingPanelLayout>
  );
}
