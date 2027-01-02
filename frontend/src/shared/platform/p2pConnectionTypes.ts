import {
  connectP2pMobile,
  disconnectP2pMobile,
  getP2pMobileStatus,
  isTauriP2pAvailable,
  pairP2pMobile,
  subscribeP2pMobileState,
  type P2pMobileConnectionStatus,
  type P2pPathType,
  type P2pRelayOverrideParams,
} from "../desktop/p2pApi";
import type { MessageKey } from "../i18n";
import {
  shouldKeepP2pTimersInBackground,
  startAndroidP2pKeepalive,
  stopAndroidP2pKeepalive,
} from "./p2pAndroidKeepalive";
import { resetPlatformForModeSwitch } from "./platform";
import {
  clearActiveRemoteEndpoint,
  getActiveRemoteEndpoint,
  getRemoteBridgeConfig,
  getRuntimeTarget,
  saveRemoteBridgeConfig,
  setActiveRemoteEndpoint,
  type RemoteBridgeConfig,
} from "./runtimeTarget";

export type P2pConnectionState =
  | "idle"
  | "discovering"
  | "connecting"
  | "authenticating"
  | "connected"
  | "reconnecting"
  | "peer_offline"
  | "auth_revoked";

export const P2P_ERROR_CODE_I18N: Readonly<Record<string, MessageKey>> = {
  PAIR_CODE_INVALID: "remoteP2p.error.pairCodeInvalid",
  PAIR_CODE_EXPIRED: "remoteP2p.error.pairCodeExpired",
  DEVICE_REVOKED: "remoteP2p.error.deviceRevoked",
  PROTOCOL_MISMATCH: "remoteP2p.error.protocolMismatch",
  BRIDGE_UNAVAILABLE: "remoteP2p.error.bridgeUnavailable",
  RELAY_UNREACHABLE: "remoteP2p.error.relayUnreachable",
  PEER_OFFLINE: "remoteP2p.error.peerOffline",
  CAMERA_PERMISSION_DENIED: "remoteP2p.error.cameraPermissionDenied",
};

export const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000, 16000, 30000] as const;
export const MAX_FAST_RETRIES = 5;
export const PEER_OFFLINE_PROBE_MS = 60_000;
export const LAN_PROBE_TIMEOUT_MS = 800;
export const BACKGROUND_PAUSE_AFTER_MS = 30_000;

export const IDLE_RESET_SNAPSHOT_PATCH: Readonly<Partial<P2pConnectionSnapshot>> = {
  state: "idle",
  pathType: "unknown",
  rttMs: null,
  localBaseUrl: "",
  retryAttempt: 0,
  nextRetryAt: null,
  errorCode: null,
  errorI18nKey: null,
  errorMessage: null,
};

export function canAutoReconnectP2p(cfg: ReturnType<typeof getRemoteBridgeConfig>): boolean {
  return (
    cfg.mode === "remote-pc" &&
    cfg.transportType === "iroh" &&
    Boolean(cfg.pcEndpointId?.trim()) &&
    cfg.autoConnect !== false &&
    !cfg.userDisconnected &&
    !cfg.revoked
  );
}

/** Whether a dropped session must stay down instead of scheduling a reconnect. */
export function isP2pReconnectSuppressed(cfg: ReturnType<typeof getRemoteBridgeConfig>): boolean {
  return (
    Boolean(cfg.userDisconnected || cfg.revoked) ||
    cfg.autoConnect === false ||
    cfg.mode !== "remote-pc" ||
    cfg.transportType !== "iroh"
  );
}

export function createInitialP2pSnapshot(cfg: ReturnType<typeof getRemoteBridgeConfig>): P2pConnectionSnapshot {
  const isRevoked = isPersistedRevokedConfig(cfg);
  return {
    state: isRevoked ? "auth_revoked" : "idle",
    pathType: "unknown",
    rttMs: null,
    pcEndpointId: cfg.pcEndpointId ?? "",
    pcName: cfg.pcName ?? "",
    relayUrl: cfg.relayUrl ?? "",
    localBaseUrl: "",
    errorCode: isRevoked ? "DEVICE_REVOKED" : null,
    errorI18nKey: isRevoked ? "remoteP2p.error.deviceRevoked" : null,
    errorMessage: null,
    retryAttempt: 0,
    nextRetryAt: null,
    relayDataSaver: false,
  };
}

export function buildRevokedSnapshotPatch(
  errorCode: string,
  errorMessage: string | null,
): Partial<P2pConnectionSnapshot> {
  return {
    state: "auth_revoked",
    localBaseUrl: "",
    rttMs: null,
    errorCode,
    errorI18nKey: mapP2pErrorI18nKey(errorCode) ?? "remoteP2p.error.deviceRevoked",
    errorMessage,
    nextRetryAt: null,
  };
}

export function buildConnectedSnapshotPatch(
  status: P2pMobileConnectionStatus,
  previous: Pick<P2pConnectionSnapshot, "pcEndpointId" | "pcName" | "relayUrl">,
): Partial<P2pConnectionSnapshot> {
  return {
    ...IDLE_RESET_SNAPSHOT_PATCH,
    state: "connected",
    pathType: status.pathType,
    rttMs: status.rttMs,
    pcEndpointId: status.pcEndpointId ?? previous.pcEndpointId,
    pcName: status.pcName ?? previous.pcName,
    relayUrl: status.relayUrl ?? previous.relayUrl,
    localBaseUrl: status.localBaseUrl ?? "",
  };
}

export interface P2pConnectionSnapshot {
  state: P2pConnectionState;
  pathType: P2pPathType | "lan";
  rttMs: number | null;
  pcEndpointId: string;
  pcName: string;
  relayUrl: string;
  localBaseUrl: string;
  errorCode: string | null;
  errorI18nKey: MessageKey | null;
  errorMessage: string | null;
  retryAttempt: number;
  nextRetryAt: number | null;
  relayDataSaver: boolean;
}

export interface P2pManagerDeps {
  isAvailable: () => boolean;
  getTarget: typeof getRuntimeTarget;
  getConfig: typeof getRemoteBridgeConfig;
  saveConfig: typeof saveRemoteBridgeConfig;
  setActiveEndpoint: typeof setActiveRemoteEndpoint;
  getActiveEndpoint: typeof getActiveRemoteEndpoint;
  clearActiveEndpoint: typeof clearActiveRemoteEndpoint;
  resetPlatform: typeof resetPlatformForModeSwitch;
  pairMobile: typeof pairP2pMobile;
  connectMobile: typeof connectP2pMobile;
  disconnectMobile: typeof disconnectP2pMobile;
  getMobileStatus: typeof getP2pMobileStatus;
  subscribeMobileState: typeof subscribeP2pMobileState;
  probeLanHealth: (lanHint: string) => Promise<boolean>;
  startKeepalive: typeof startAndroidP2pKeepalive;
  stopKeepalive: typeof stopAndroidP2pKeepalive;
  keepTimersInBackground: () => boolean;
  now: () => number;
  random: () => number;
}

export async function defaultProbeLanHealth(lanHint: string): Promise<boolean> {
  const cleaned = lanHint.trim();
  if (!cleaned || typeof fetch === "undefined") {
    return false;
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), LAN_PROBE_TIMEOUT_MS);
  try {
    const resp = await fetch(`http://${cleaned}/api/health`, {
      method: "GET",
      signal: controller.signal,
    });
    return resp.ok;
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export const DEFAULT_P2P_MANAGER_DEPS: P2pManagerDeps = {
  isAvailable: isTauriP2pAvailable,
  getTarget: getRuntimeTarget,
  getConfig: getRemoteBridgeConfig,
  saveConfig: saveRemoteBridgeConfig,
  setActiveEndpoint: setActiveRemoteEndpoint,
  getActiveEndpoint: getActiveRemoteEndpoint,
  clearActiveEndpoint: clearActiveRemoteEndpoint,
  resetPlatform: resetPlatformForModeSwitch,
  pairMobile: pairP2pMobile,
  connectMobile: connectP2pMobile,
  disconnectMobile: disconnectP2pMobile,
  getMobileStatus: getP2pMobileStatus,
  subscribeMobileState: subscribeP2pMobileState,
  probeLanHealth: defaultProbeLanHealth,
  startKeepalive: startAndroidP2pKeepalive,
  stopKeepalive: stopAndroidP2pKeepalive,
  keepTimersInBackground: shouldKeepP2pTimersInBackground,
  now: () => Date.now(),
  random: () => Math.random(),
};

export function mapP2pErrorI18nKey(errorCode?: string | null): MessageKey | null {
  if (!errorCode) {
    return null;
  }
  return P2P_ERROR_CODE_I18N[errorCode.trim().toUpperCase()] ?? null;
}

export function parsePairingUriMeta(uri: string): {
  pcEndpointId?: string;
  pcName?: string;
  relayUrl?: string;
  lanHint?: string;
} {
  try {
    const parsed = new URL(uri.trim());
    if (parsed.protocol !== "shinsekai:" || parsed.hostname !== "pair") {
      return {};
    }
    const q = parsed.searchParams;
    return {
      pcEndpointId: q.get("eid")?.trim() || undefined,
      pcName: q.get("name")?.trim() || undefined,
      relayUrl: q.get("relay")?.trim() || undefined,
      lanHint: q.get("lan")?.trim() || undefined,
    };
  } catch {
    return {};
  }
}

export function defaultDeviceLabel(): string {
  if (typeof navigator !== "undefined" && navigator.userAgent) {
    if (/Android/i.test(navigator.userAgent)) return "Shinsekai Android";
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return "Shinsekai iOS";
  }
  return "Shinsekai Mobile";
}

export function buildRelayOverrideParams(cfg: ReturnType<typeof getRemoteBridgeConfig>): P2pRelayOverrideParams {
  return {
    customRelayEnabled: Boolean(cfg.customRelayEnabled),
    customRelayUrl: cfg.customRelayUrl ?? "",
    customRelayQuicPort: cfg.customRelayQuicPort ?? 7842,
    bootstrapUrl: cfg.bootstrapUrl ?? "",
  };
}

export function bindP2pWindowListeners(
  onOnlineResume: () => void,
  onHidden: () => void,
  onVisibleResume: () => void,
): (() => void) | null {
  if (typeof window === "undefined") {
    return null;
  }
  const handleVisibility = () => {
    if (typeof document === "undefined") {
      return;
    }
    if (document.visibilityState === "hidden") {
      onHidden();
    } else {
      onVisibleResume();
    }
  };
  window.addEventListener("online", onOnlineResume);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }
  return () => {
    window.removeEventListener("online", onOnlineResume);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibility);
    }
  };
}

export function isPersistedRevokedConfig(cfg: RemoteBridgeConfig): boolean {
  return (
    Boolean(cfg.revoked) &&
    cfg.mode === "remote-pc" &&
    cfg.transportType === "iroh" &&
    Boolean(cfg.pcEndpointId?.trim())
  );
}

export interface P2pRetryTiming {
  attempt: number;
  isOfflineMode: boolean;
  delayMs: number;
  nextRetryAt: number;
}

export function computeP2pRetryTiming(previousAttempt: number, nowMs: number, randomValue: number): P2pRetryTiming {
  const attempt = previousAttempt + 1;
  const isOfflineMode = attempt > MAX_FAST_RETRIES;
  const baseDelay = isOfflineMode
    ? PEER_OFFLINE_PROBE_MS
    : BACKOFF_SCHEDULE_MS[Math.min(attempt - 1, BACKOFF_SCHEDULE_MS.length - 1)];
  const jitterFactor = isOfflineMode ? 1 : 0.75 + randomValue * 0.5;
  const delayMs = Math.max(250, Math.round(baseDelay * jitterFactor));
  return {
    attempt,
    isOfflineMode,
    delayMs,
    nextRetryAt: nowMs + delayMs,
  };
}
