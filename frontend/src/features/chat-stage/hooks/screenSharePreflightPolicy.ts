import { installMissingRuntimeDependency } from "../../../entities/chat/repository";
import { downloadModelAsset } from "../../../entities/model-assets/repository";
import { getPerceptionStatus, startPerceptionLocalServer } from "../../../entities/perception/repository";
import { DEFAULT_PERCEPTION_MODEL } from "../../../shared/platform/perceptionModel";
import type {
  ModelAssetRef,
  PerceptionLocalServerStatus,
  PerceptionSetupStatus,
  PerceptionStatusResponse,
  TaskSnapshot,
} from "../../../shared/platform/types";

export type PerceptionPreflightMode = "screen_share" | "video_call";

export type ScreenSharePreflightPhase =
  | "idle"
  | "checking"
  | "setup_needed"
  | "installing"
  | "starting"
  | "ready"
  | "remote_only"
  | "error";

export type ScreenSharePreflightErrorKind =
  | "check_timeout"
  | "model_mismatch"
  | "unreachable"
  | "server_failed"
  | "setup_error"
  | "missing_gguf"
  | "unknown";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "0.0.0.0", "::1"]);
const PERCEPTION_VLM_ASSET: ModelAssetRef = { assetId: "perception.vlm" };

export function isLocalPerceptionBaseUrl(baseUrl: string | undefined): boolean {
  const clean = (baseUrl || "").trim();
  if (!clean) return true;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== "http:") return false;
    return LOCAL_HOSTS.has(parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase());
  } catch {
    return false;
  }
}

export function isPerceptionServiceReady(response: PerceptionStatusResponse): boolean {
  return Boolean(response.health?.ok && response.health.modelPresent !== false);
}

export function isLocalServerUnsupportedByResponse(response: PerceptionStatusResponse): boolean {
  return (
    response.localServerSupported === false ||
    response.setup?.status === "remote_only" ||
    response.setup?.localServerSupported === false ||
    response.localServer?.state === "unsupported" ||
    response.localServer?.localServerSupported === false
  );
}

export function isSameLocalTarget(
  localServer: PerceptionLocalServerStatus | undefined,
  config: PerceptionStatusResponse["config"] | undefined,
): boolean {
  if (!localServer || !config) return false;
  const srvBase = localServer.baseUrl.trim().replace(/\/+$/, "");
  const cfgBase = config.baseUrl.trim().replace(/\/+$/, "");
  return srvBase === cfgBase && localServer.model.trim() === config.model.trim();
}

export function isStaleManagedLocalServer(response: PerceptionStatusResponse, localEndpoint: boolean): boolean {
  return Boolean(
    localEndpoint &&
    response.localServer?.managed &&
    response.localServer.state === "running" &&
    isSameLocalTarget(response.localServer, response.config),
  );
}

/** The local service is installed and simply not running: sharing needs it started. */
export function canStartStoppedLocalServer(response: PerceptionStatusResponse): boolean {
  const local = isLocalPerceptionBaseUrl(response.config?.baseUrl);
  return (
    local &&
    !response.health?.ok &&
    !isLocalServerUnsupportedByResponse(response) &&
    !isStaleManagedLocalServer(response, local) &&
    response.localServer?.state !== "starting" &&
    (!response.setup || response.setup.status === "ready")
  );
}

/** Sharing went ahead before the check had started the service; start it all the same. */
export async function startSkippedLocalServer(): Promise<void> {
  try {
    if (canStartStoppedLocalServer(await getPerceptionStatus({ probe: true }))) {
      await startPerceptionLocalServer();
    }
  } catch {
    // The stage keeps saying that nobody is watching while the service cannot be reached.
  }
}

export function isServerTerminalFailure(server: PerceptionLocalServerStatus | undefined): boolean {
  if (!server) return false;
  return (
    server.state === "failed" || server.state === "stopped" || (server.state === "starting" && Boolean(server.error))
  );
}

export function dependencyPackageLabel(packageName: string | undefined, fallback = "torch"): string {
  const label = String(packageName || "")
    .replace(/(?:\[|[<>=!~]).*$/, "")
    .trim();
  return label || fallback;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

export type PreflightPrepOutcome =
  | { kind: "cancelled" }
  | { kind: "remote_only" }
  | { kind: "ready_to_start" }
  | { detail?: string; errorKind: ScreenSharePreflightErrorKind; kind: "error" };

export async function runPreflightPreparationFlow(options: {
  isCurrent: () => boolean;
  onInstallingPackage: (pkg: string | undefined) => void;
  onSetup: (setup: PerceptionSetupStatus | null) => void;
  onStatus: (response: PerceptionStatusResponse) => void;
  onTask: (task: TaskSnapshot | null) => void;
}): Promise<PreflightPrepOutcome> {
  const { isCurrent, onInstallingPackage, onSetup, onStatus, onTask } = options;
  let response = await getPerceptionStatus({ probe: false });
  if (!isCurrent()) return { kind: "cancelled" };
  onStatus(response);
  if (isLocalServerUnsupportedByResponse(response)) {
    return { kind: "remote_only" };
  }
  let nextSetup = response.setup ?? null;

  if (nextSetup?.status === "missing_dependency") {
    onInstallingPackage(dependencyPackageLabel(nextSetup.packageName, "torch"));
    const pythonPath = (nextSetup.pythonPath || response.localServer?.pythonPath || "").trim();
    await installMissingRuntimeDependency(
      {
        moduleName: nextSetup.moduleName?.trim() || "perception",
        ...(pythonPath ? { pythonPath } : {}),
      },
      {
        onTaskUpdate(nextTask) {
          if (isCurrent()) onTask(nextTask);
        },
      },
    );
    if (!isCurrent()) return { kind: "cancelled" };
    onTask(null);
    onInstallingPackage(undefined);
    response = await getPerceptionStatus({ probe: false });
    if (!isCurrent()) return { kind: "cancelled" };
    onStatus(response);
    nextSetup = response.setup ?? null;
  }

  if (nextSetup?.status === "missing_dependency" || nextSetup?.status === "error") {
    return { detail: nextSetup.message || "", errorKind: "setup_error", kind: "error" };
  }

  if (nextSetup && !nextSetup.modelCached) {
    if (nextSetup.downloadable === false) {
      return { detail: nextSetup.message || "", errorKind: "missing_gguf", kind: "error" };
    }
    const configuredModel = (response.config?.model || "").trim() || DEFAULT_PERCEPTION_MODEL;
    const assetRef: ModelAssetRef =
      configuredModel === DEFAULT_PERCEPTION_MODEL
        ? PERCEPTION_VLM_ASSET
        : { assetId: "perception.vlm", configured: true };
    const result = await downloadModelAsset(assetRef, {
      onTaskUpdate(nextTask) {
        if (isCurrent()) onTask(nextTask);
      },
    });
    if (!isCurrent()) return { kind: "cancelled" };
    onTask(null);
    response = await getPerceptionStatus({ probe: false });
    if (!isCurrent()) return { kind: "cancelled" };
    onStatus(response);
    const refreshedSetup: PerceptionSetupStatus = response.setup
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
    onSetup(refreshedSetup);
    if (!refreshedSetup.modelCached) {
      return { errorKind: "setup_error", kind: "error" };
    }
  }

  return { kind: "ready_to_start" };
}
