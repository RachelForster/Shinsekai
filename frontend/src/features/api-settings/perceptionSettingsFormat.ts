import type { ApiConfig } from "../../entities/config/types";
import { PERCEPTION_DEFAULTS, PERCEPTION_PROBE_FALLBACK_API_KEY } from "../../shared/config/perceptionDefaults";
import { useI18n } from "../../shared/i18n";
import { effectivePerceptionModel } from "../../shared/platform/perceptionModel";
import type {
  PerceptionHealthProbe,
  PerceptionLocalServerStatus,
  PerceptionSetupStatus,
  PerceptionStatusResponse,
  TaskSnapshot,
} from "../../shared/platform/types";

export const PERCEPTION_VLM_ASSET = { assetId: "perception.vlm" } as const;

export function dependencyPackageLabel(packageName: string | undefined, fallback: string) {
  const label = String(packageName || "")
    .replace(/(?:\[|[<>=!~]).*$/, "")
    .trim();
  return label || fallback;
}

export function endpointOptions(draft: ApiConfig) {
  return {
    apiKey: draft.perception_api_key || PERCEPTION_PROBE_FALLBACK_API_KEY,
    baseUrl: draft.perception_base_url || PERCEPTION_DEFAULTS.baseUrl,
    model: effectivePerceptionModel(draft),
  };
}

export function statusQueryOptions(draft: ApiConfig) {
  const model = effectivePerceptionModel(draft);
  const pythonPath = (draft.perception_python_path || "").trim();
  return {
    probe: false,
    model,
    ...(pythonPath ? { pythonPath } : {}),
  };
}

export function isLocalPerceptionServerSupportedFromStatus(
  response: Pick<PerceptionStatusResponse, "localServer" | "localServerSupported" | "setup"> | null | undefined,
): boolean {
  if (!response) {
    return true;
  }
  if (typeof response.localServerSupported === "boolean") {
    return response.localServerSupported;
  }
  if (response.setup) {
    if (response.setup.status === "remote_only") {
      return false;
    }
    if (typeof response.setup.localServerSupported === "boolean") {
      return response.setup.localServerSupported;
    }
  }
  if (response.localServer) {
    if (response.localServer.state === "unsupported") {
      return false;
    }
    if (typeof response.localServer.localServerSupported === "boolean") {
      return response.localServer.localServerSupported;
    }
  }
  return true;
}

export function perceptionSetupStatusLabel(setup: PerceptionSetupStatus | null, t: ReturnType<typeof useI18n>["t"]) {
  if (!setup) {
    return t("api.perception.setupUnknown");
  }
  if (setup.status === "remote_only") {
    return t("api.perception.remoteOnlyStatus");
  }
  if (setup.status === "missing_dependency") {
    return t("api.perception.missingDependency", { packageName: setup.packageName || "torch" });
  }
  if (setup.status === "error") {
    return setup.message || t("api.perception.setupError");
  }
  if (setup.status === "ready" || setup.modelCached) {
    return t("api.perception.setupReady");
  }
  return setup.message || t("api.perception.setupModelMissing");
}

export function perceptionActionLabel(setup: PerceptionSetupStatus | null, t: ReturnType<typeof useI18n>["t"]) {
  if (!setup) {
    return t("api.perception.checkSetup");
  }
  if (setup.status === "missing_dependency") {
    return setup.modelCached || setup.downloadable === false
      ? t("api.perception.installDependency")
      : t("api.perception.installAndDownload");
  }
  if (setup.status === "error" || setup.modelCached || setup.downloadable === false) {
    return t("api.perception.recheckModel");
  }
  return t("api.perception.downloadModel");
}

export function perceptionTaskLabels(
  task: TaskSnapshot,
  t: ReturnType<typeof useI18n>["t"],
  dependencyPackage = "torch",
) {
  const dependencyTask = task.kind === "runtime-dependency-install";
  const phase =
    task.phase === "pip"
      ? t("api.perception.installingDependency", { packageName: dependencyPackage })
      : task.phase === "queued"
        ? t("api.perception.taskInProgress")
        : task.phase === "download"
          ? t("api.perception.downloading")
          : task.phase === "verify"
            ? t("api.perception.taskVerifying")
            : task.phase === "completed"
              ? t(dependencyTask ? "api.perception.dependencyInstalled" : "api.perception.modelCached")
              : task.phase === "failed"
                ? t(dependencyTask ? "api.perception.dependencyInstallFailed" : "api.perception.modelDownloadFailed")
                : undefined;
  const status =
    task.status === "running"
      ? t("api.perception.taskInProgress")
      : task.status === "succeeded"
        ? t(dependencyTask ? "api.perception.dependencyInstalled" : "api.perception.modelCached")
        : task.status === "failed"
          ? t(dependencyTask ? "api.perception.dependencyInstallFailed" : "api.perception.modelDownloadFailed")
          : undefined;
  return { phase, status };
}

export function perceptionBusyLabel(
  task: TaskSnapshot | null,
  t: ReturnType<typeof useI18n>["t"],
  dependencyPackage?: string,
) {
  if (!task) {
    return dependencyPackage
      ? t("api.perception.installingDependency", { packageName: dependencyPackage })
      : t("api.perception.checking");
  }
  return perceptionTaskLabels(task, t, dependencyPackage).phase || t("api.perception.checking");
}

export function formatProbeStatus(probe: PerceptionHealthProbe, t: ReturnType<typeof useI18n>["t"]) {
  if (!probe.ok) {
    return t("api.perception.statusUnreachable", { error: probe.error || "—" });
  }
  if (probe.modelPresent === false) {
    return t("api.perception.statusModelMismatch", {
      models: probe.models.length ? probe.models.join(", ") : "—",
    });
  }
  if (probe.imageTest) {
    return probe.imageTest.ok
      ? t("api.perception.imageTestPassed")
      : t("api.perception.imageTestFailed", { error: probe.imageTest.error || "—" });
  }
  return t("api.perception.statusReady");
}

export function formatLocalServerStatus(
  server: PerceptionLocalServerStatus | null,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (!server) {
    return t("api.perception.statusUnknown");
  }
  if (server.state === "unsupported") {
    return t("api.perception.remoteOnlyStatus");
  }
  if (server.state === "stopped") {
    return t("api.perception.serverStopped");
  }
  if (server.state === "starting") {
    return t("api.perception.serverStarting");
  }
  if (server.state === "running") {
    return t("api.perception.serverRunning");
  }
  if (server.state === "external_running") {
    return t("api.perception.serverExternalRunning");
  }
  return t("api.perception.serverFailed", { error: server.error || "—" });
}
