import { useEffect, useRef, useState } from "react";

import { installMissingRuntimeDependency } from "../../entities/chat/repository";
import type { ApiConfig } from "../../entities/config/types";
import { downloadModelAsset } from "../../entities/model-assets/repository";
import {
  getPerceptionStatus,
  startPerceptionLocalServer,
  stopPerceptionLocalServer,
  testPerceptionImage,
} from "../../entities/perception/repository";
import { useI18n } from "../../shared/i18n";
import { DEFAULT_PERCEPTION_MODEL, effectivePerceptionModel } from "../../shared/platform/perceptionModel";
import { resolvePlatformHttpUrl } from "../../shared/platform/platform";
import { isDesktopOnlyFeaturesHidden } from "../../shared/platform/runtimeTarget";
import type {
  ModelAssetRef,
  PerceptionHealthProbe,
  PerceptionLocalServerStatus,
  PerceptionSetupStatus,
  TaskSnapshot,
} from "../../shared/platform/types";
import { useToast } from "../../shared/ui";
import { DEFAULT_PERCEPTION_BASE_URL } from "./apiSettingsUtils";
import {
  dependencyPackageLabel,
  endpointOptions,
  isLocalPerceptionServerSupportedFromStatus,
  PERCEPTION_VLM_ASSET,
  statusQueryOptions,
} from "./perceptionSettingsFormat";

interface UsePerceptionSettingsOptions {
  draft: ApiConfig;
  onChange: (draft: ApiConfig) => void;
  savedModel?: string;
  savedUseGguf?: boolean;
}

export function usePerceptionSettings({ draft, onChange, savedModel, savedUseGguf }: UsePerceptionSettingsOptions) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [probing, setProbing] = useState(false);
  const [serverActionPending, setServerActionPending] = useState(false);
  const [probeResult, setProbeResult] = useState<PerceptionHealthProbe | null>(null);
  const [localServer, setLocalServer] = useState<PerceptionLocalServerStatus | null>(null);
  const [localServerSupported, setLocalServerSupported] = useState(() => !isDesktopOnlyFeaturesHidden());
  const [setupStatus, setSetupStatus] = useState<PerceptionSetupStatus | null>(null);
  const [setupTask, setSetupTask] = useState<TaskSnapshot | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [installingDependencyPackage, setInstallingDependencyPackage] = useState<string>();
  const [resolvedIngestUrl, setResolvedIngestUrl] = useState(() => resolvePlatformHttpUrl("/api/perception/ingest"));
  const setupInFlightRef = useRef(false);
  const setupTokenRef = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const patch = (changes: Partial<ApiConfig>) => onChange({ ...draftRef.current, ...changes });

  useEffect(() => {
    if (setupInFlightRef.current) {
      return;
    }
    const token = setupTokenRef.current + 1;
    setupTokenRef.current = token;
    void getPerceptionStatus(statusQueryOptions(draftRef.current))
      .then((response) => {
        if (setupTokenRef.current !== token) return;
        setLocalServerSupported(isLocalPerceptionServerSupportedFromStatus(response));
        if (response.ingestUrl) {
          setResolvedIngestUrl(response.ingestUrl);
        }
        if (response.localServer) {
          setLocalServer(response.localServer);
        }
        if (response.setup) {
          setSetupStatus(response.setup);
        }
      })
      .catch(() => {
        // Ignore background status sync errors on mount.
      });
    return () => {
      setupTokenRef.current += 1;
    };
  }, [savedUseGguf, draft.perception_use_gguf, draft.perception_model, draft.perception_python_path]);

  useEffect(() => {
    if (localServer?.state !== "starting") {
      return;
    }
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      const response = await getPerceptionStatus(statusQueryOptions(draftRef.current)).catch(() => null);
      if (cancelled) return;
      if (response) {
        setLocalServerSupported(isLocalPerceptionServerSupportedFromStatus(response));
      }
      const nextServer = response?.localServer;
      if (response?.setup) {
        setSetupStatus(response.setup);
      }
      if (nextServer?.state === "running") {
        const probed = await getPerceptionStatus({
          ...endpointOptions(draftRef.current),
          ...(draftRef.current.perception_python_path ? { pythonPath: draftRef.current.perception_python_path } : {}),
          probe: true,
        }).catch(() => null);
        if (cancelled) return;
        setProbeResult(probed?.health ?? null);
      }
      if (nextServer) setLocalServer(nextServer);
      if (!nextServer || nextServer.state === "starting") {
        timer = window.setTimeout(() => void poll(), 900);
      }
    };
    timer = window.setTimeout(() => void poll(), 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [localServer?.state]);

  const preparePerception = async () => {
    if (setupInFlightRef.current) {
      return;
    }
    setupInFlightRef.current = true;
    const token = setupTokenRef.current + 1;
    setupTokenRef.current = token;
    setPreparing(true);
    setSetupTask(null);
    try {
      let response = await getPerceptionStatus(statusQueryOptions(draftRef.current));
      if (setupTokenRef.current !== token) {
        return;
      }
      setLocalServerSupported(isLocalPerceptionServerSupportedFromStatus(response));
      if (response.localServer) {
        setLocalServer(response.localServer);
      }
      let nextSetup = response.setup ?? null;
      setSetupStatus(nextSetup);
      if (!isLocalPerceptionServerSupportedFromStatus(response)) {
        return;
      }

      if (nextSetup?.status === "missing_dependency") {
        const missing = nextSetup;
        setInstallingDependencyPackage(dependencyPackageLabel(missing.packageName, "torch"));
        const pythonPath = (draftRef.current.perception_python_path || "").trim();
        await installMissingRuntimeDependency(
          {
            moduleName: missing.moduleName?.trim() || "perception",
            ...(pythonPath ? { pythonPath } : {}),
          },
          {
            onTaskUpdate(nextTask) {
              if (setupTokenRef.current === token) {
                setSetupTask(nextTask);
              }
            },
          },
        );
        if (setupTokenRef.current !== token) {
          return;
        }
        setSetupTask(null);
        setInstallingDependencyPackage(undefined);
        response = await getPerceptionStatus(statusQueryOptions(draftRef.current));
        if (setupTokenRef.current !== token) {
          return;
        }
        if (response.localServer) {
          setLocalServer(response.localServer);
        }
        nextSetup = response.setup ?? null;
        setSetupStatus(nextSetup);
      }

      if (nextSetup?.status === "missing_dependency" || nextSetup?.status === "error") {
        showToast({
          kind: "error",
          message:
            nextSetup.status === "missing_dependency"
              ? t("api.perception.missingDependency", { packageName: nextSetup.packageName || "torch" })
              : nextSetup.message || t("api.perception.setupError"),
          title: t("api.perception.title"),
        });
        return;
      }

      if (
        !nextSetup ||
        nextSetup.modelCached ||
        nextSetup.downloadable === false ||
        draftRef.current.perception_use_gguf
      ) {
        return;
      }

      const rawModel = (draftRef.current.perception_model || "").trim() || DEFAULT_PERCEPTION_MODEL;
      const persistedModel = (savedModel || "").trim() || DEFAULT_PERCEPTION_MODEL;
      let assetRef: ModelAssetRef;
      if (rawModel === DEFAULT_PERCEPTION_MODEL) {
        assetRef = PERCEPTION_VLM_ASSET;
      } else if (savedModel !== undefined && rawModel === persistedModel) {
        assetRef = { assetId: "perception.vlm", configured: true };
      } else {
        showToast({
          kind: "info",
          message: t("api.perception.saveCustomModelFirst"),
          title: t("api.perception.title"),
        });
        return;
      }

      const result = await downloadModelAsset(assetRef, {
        onTaskUpdate(nextTask) {
          if (setupTokenRef.current === token) {
            setSetupTask(nextTask);
          }
        },
      });
      if (setupTokenRef.current !== token) {
        return;
      }
      setSetupTask(null);
      response = await getPerceptionStatus(statusQueryOptions(draftRef.current));
      if (setupTokenRef.current !== token) {
        return;
      }
      if (response.localServer) {
        setLocalServer(response.localServer);
      }
      const refreshed: PerceptionSetupStatus = response.setup
        ? {
            ...response.setup,
            modelCached: Boolean(response.setup.modelCached || result.cached),
            status: response.setup.modelCached || result.cached ? "ready" : response.setup.status,
          }
        : {
            downloadable: true,
            modelCached: Boolean(result.cached),
            status: result.cached ? "ready" : "not_started",
          };
      setSetupStatus(refreshed);
      if (!refreshed.modelCached) {
        throw new Error(t("api.perception.modelDownloadFailed"));
      }
    } catch (error) {
      if (setupTokenRef.current === token) {
        setSetupTask(null);
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("api.perception.modelDownloadFailed"),
          title: t("api.perception.title"),
        });
      }
    } finally {
      setupInFlightRef.current = false;
      if (setupTokenRef.current === token) {
        setInstallingDependencyPackage(undefined);
        setPreparing(false);
      }
    }
  };

  const handleProbe = async (testImage = false) => {
    setProbing(true);
    try {
      const options = endpointOptions(draftRef.current);
      if (testImage) {
        setProbeResult(await testPerceptionImage(options));
        return;
      }
      const response = await getPerceptionStatus({
        ...options,
        ...(draftRef.current.perception_python_path ? { pythonPath: draftRef.current.perception_python_path } : {}),
        probe: true,
      });
      setLocalServerSupported(isLocalPerceptionServerSupportedFromStatus(response));
      if (response.ingestUrl) {
        setResolvedIngestUrl(response.ingestUrl);
      }
      if (response.localServer) {
        setLocalServer(response.localServer);
      }
      if (response.setup) {
        setSetupStatus(response.setup);
      }
      setProbeResult(response.health ?? null);
    } catch (error) {
      const fallback: PerceptionHealthProbe = {
        baseUrl: draftRef.current.perception_base_url || DEFAULT_PERCEPTION_BASE_URL,
        configuredModel: effectivePerceptionModel(draftRef.current),
        error: error instanceof Error ? error.message : String(error),
        models: [],
        ok: false,
      };
      setProbeResult(fallback);
    } finally {
      setProbing(false);
    }
  };

  const handleStartLocalServer = async () => {
    setServerActionPending(true);
    setProbeResult(null);
    try {
      const result = await startPerceptionLocalServer({
        baseUrl: draftRef.current.perception_base_url || DEFAULT_PERCEPTION_BASE_URL,
        model: effectivePerceptionModel(draftRef.current),
        pythonPath: draftRef.current.perception_python_path || "",
      });
      const srv = result.localServer;
      setLocalServer(srv);
      if (srv.state === "running" || srv.state === "external_running") {
        await handleProbe();
      }
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
        title: t("api.perception.title"),
      });
    } finally {
      setServerActionPending(false);
    }
  };

  const handleStopLocalServer = async () => {
    setServerActionPending(true);
    try {
      const result = await stopPerceptionLocalServer();
      setLocalServer(result.localServer);
      setProbeResult(null);
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
        title: t("api.perception.title"),
      });
    } finally {
      setServerActionPending(false);
    }
  };

  const handleCopyIngestUrl = async () => {
    try {
      await navigator.clipboard?.writeText(resolvedIngestUrl);
      showToast({ kind: "success", title: t("api.perception.endpointCopied") });
    } catch {
      // Clipboard may be unavailable in non-secure browser contexts.
    }
  };

  return {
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
  };
}
