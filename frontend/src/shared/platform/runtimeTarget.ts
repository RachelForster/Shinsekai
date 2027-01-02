import { isMobileUserAgent, isTauriWebview } from "../desktop/tauriEnv";

export type RuntimeTarget = "desktop" | "mobile" | "toy" | "web";
export type MobileConnectionMode = "standalone" | "remote-pc";
export type RemoteTransportType = "iroh" | "lan";

export interface RemoteBridgeConfig {
  mode: MobileConnectionMode;
  transportType?: RemoteTransportType;
  url: string;
  token: string;
  pcEndpointId?: string;
  pcName?: string;
  relayUrl?: string;
  bootstrapUrl?: string;
  customRelayEnabled?: boolean;
  customRelayUrl?: string;
  customRelayQuicPort?: number;
  lanHint?: string;
  autoConnect?: boolean;
  userDisconnected?: boolean;
  revoked?: boolean;
}

export interface ActiveRemoteEndpoint {
  apiBase: string;
  token: string;
  pathType: "direct" | "relay" | "lan" | "unknown";
  /** The computer at the other end. While a new one is being paired, the saved settings still name the one before. */
  pcEndpointId?: string | null;
}

const REMOTE_BRIDGE_STORAGE_KEY = "shinsekai-remote-bridge-v1";
export const RUNTIME_MODE_CHANGE_EVENT = "shinsekai:runtime-mode-change";
const DEFAULT_REMOTE_BRIDGE_CONFIG: RemoteBridgeConfig = {
  mode: "standalone",
  transportType: "lan",
  url: "",
  token: "",
  pcEndpointId: "",
  pcName: "",
  relayUrl: "",
  bootstrapUrl: "",
  customRelayEnabled: false,
  customRelayUrl: "",
  customRelayQuicPort: 7842,
  lanHint: "",
  autoConnect: true,
  userDisconnected: false,
  revoked: false,
};

let activeRemoteEndpoint: ActiveRemoteEndpoint | null = null;

export function setActiveRemoteEndpoint(endpoint: ActiveRemoteEndpoint | null): void {
  activeRemoteEndpoint = endpoint
    ? {
        apiBase: endpoint.apiBase.trim().replace(/\/+$/, ""),
        token: endpoint.token.trim(),
        pathType: endpoint.pathType,
        pcEndpointId: endpoint.pcEndpointId?.trim(),
      }
    : null;
}

export function getActiveRemoteEndpoint(): ActiveRemoteEndpoint | null {
  return activeRemoteEndpoint;
}

export function clearActiveRemoteEndpoint(): void {
  activeRemoteEndpoint = null;
}

function hasToyContainer(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return Boolean((window as Window & { toy?: unknown }).toy);
}

export function getRuntimeTarget(): RuntimeTarget {
  const explicit = import.meta.env.VITE_SHINSEKAI_TARGET?.trim().toLowerCase();
  if (explicit === "toy" || explicit === "mobile" || explicit === "desktop" || explicit === "web") {
    return explicit;
  }
  if (hasToyContainer()) {
    return "toy";
  }
  if (isTauriWebview()) {
    return isMobileUserAgent() ? "mobile" : "desktop";
  }
  return "web";
}

function strOrEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function getRemoteBridgeConfig(): RemoteBridgeConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_REMOTE_BRIDGE_CONFIG };
  }
  try {
    const raw = window.localStorage?.getItem(REMOTE_BRIDGE_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_REMOTE_BRIDGE_CONFIG };
    }
    const parsed = JSON.parse(raw) as Partial<RemoteBridgeConfig> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_REMOTE_BRIDGE_CONFIG };
    }
    const pcEndpointId = strOrEmpty(parsed.pcEndpointId);
    const transportType: RemoteTransportType =
      parsed.transportType === "iroh" || parsed.transportType === "lan"
        ? parsed.transportType
        : pcEndpointId
          ? "iroh"
          : "lan";
    const quicPort =
      typeof parsed.customRelayQuicPort === "number" &&
      Number.isInteger(parsed.customRelayQuicPort) &&
      parsed.customRelayQuicPort >= 0 &&
      parsed.customRelayQuicPort <= 65535
        ? parsed.customRelayQuicPort
        : 7842;
    return {
      mode: parsed.mode === "remote-pc" ? "remote-pc" : "standalone",
      transportType,
      url: strOrEmpty(parsed.url),
      token: strOrEmpty(parsed.token),
      pcEndpointId,
      pcName: strOrEmpty(parsed.pcName),
      relayUrl: strOrEmpty(parsed.relayUrl),
      bootstrapUrl: strOrEmpty(parsed.bootstrapUrl),
      customRelayEnabled: Boolean(parsed.customRelayEnabled),
      customRelayUrl: strOrEmpty(parsed.customRelayUrl),
      customRelayQuicPort: quicPort,
      lanHint: strOrEmpty(parsed.lanHint),
      autoConnect: parsed.autoConnect !== false,
      userDisconnected: Boolean(parsed.userDisconnected),
      revoked: Boolean(parsed.revoked),
    };
  } catch {
    return { ...DEFAULT_REMOTE_BRIDGE_CONFIG };
  }
}

export function saveRemoteBridgeConfig(patch: Partial<RemoteBridgeConfig>): RemoteBridgeConfig {
  const current = getRemoteBridgeConfig();
  const nextEndpointId = patch.pcEndpointId !== undefined ? patch.pcEndpointId.trim() : (current.pcEndpointId ?? "");
  const nextTransport: RemoteTransportType =
    patch.transportType ?? (current.transportType || (nextEndpointId ? "iroh" : "lan"));
  const next: RemoteBridgeConfig = {
    mode: patch.mode ?? current.mode,
    transportType: nextTransport,
    url: patch.url !== undefined ? patch.url.trim().replace(/\/+$/, "") : current.url,
    token: patch.token !== undefined ? patch.token.trim() : current.token,
    pcEndpointId: nextEndpointId,
    pcName: patch.pcName !== undefined ? patch.pcName.trim() : current.pcName,
    relayUrl: patch.relayUrl !== undefined ? patch.relayUrl.trim() : current.relayUrl,
    bootstrapUrl: patch.bootstrapUrl !== undefined ? patch.bootstrapUrl.trim() : current.bootstrapUrl,
    customRelayEnabled: patch.customRelayEnabled ?? current.customRelayEnabled,
    customRelayUrl: patch.customRelayUrl !== undefined ? patch.customRelayUrl.trim() : current.customRelayUrl,
    customRelayQuicPort: patch.customRelayQuicPort ?? current.customRelayQuicPort ?? 7842,
    lanHint: patch.lanHint !== undefined ? patch.lanHint.trim() : current.lanHint,
    autoConnect: patch.autoConnect ?? current.autoConnect ?? true,
    userDisconnected: patch.userDisconnected ?? current.userDisconnected ?? false,
    revoked: patch.revoked ?? current.revoked ?? false,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.setItem(REMOTE_BRIDGE_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(RUNTIME_MODE_CHANGE_EVENT));
    } catch {
      // Ignore storage quota/security errors in restricted contexts.
    }
  }
  return next;
}

export function getExplicitBridgeUrl(): string {
  if (typeof window !== "undefined") {
    const bridgeParam = new URLSearchParams(window.location.search).get("shinsekai_bridge")?.trim();
    if (bridgeParam) {
      return bridgeParam;
    }
  }
  return import.meta.env.VITE_SHINSEKAI_API_BASE?.trim() ?? "";
}

export function hasExplicitBridgeOverride(): boolean {
  return Boolean(getExplicitBridgeUrl());
}

export function isLoopbackBridgeUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname.startsWith("127.") ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function isRemotePcConfigured(config: RemoteBridgeConfig = getRemoteBridgeConfig()): boolean {
  if (config.mode !== "remote-pc") {
    return false;
  }
  if (config.transportType === "iroh") {
    return Boolean(config.pcEndpointId?.trim());
  }
  return Boolean(config.url.trim());
}

export function canConnectRemotePc(): boolean {
  const target = getRuntimeTarget();
  return (
    target === "mobile" ||
    (target === "web" && (import.meta.env.VITE_SHINSEKAI_STANDALONE === "true" || isRemotePcActive()))
  );
}

export function isRemotePcActive(): boolean {
  const target = getRuntimeTarget();
  if (target === "toy" || target === "desktop") {
    return false;
  }
  const config = getRemoteBridgeConfig();
  const configured = isRemotePcConfigured(config);
  if (!configured) {
    return false;
  }
  // On Android mobile shells, a persisted remote-pc mode takes precedence over the
  // embedded Chaquopy loopback bridge passed via ?shinsekai_bridge=http://127.0.0.1:...
  if (target === "mobile" && (!hasExplicitBridgeOverride() || isLoopbackBridgeUrl(getExplicitBridgeUrl()))) {
    return true;
  }
  if (hasExplicitBridgeOverride()) {
    return false;
  }
  return true;
}

export function isStandaloneRuntimeActive(): boolean {
  if (hasExplicitBridgeOverride()) {
    return false;
  }
  const target = getRuntimeTarget();
  if (target === "toy") {
    return true;
  }
  if (import.meta.env.VITE_SHINSEKAI_STANDALONE === "true") {
    return !isRemotePcActive();
  }
  if (target === "mobile") {
    return !isRemotePcConfigured();
  }
  return false;
}

/** Whether a folder on the computer can be opened from here; a phone cannot, connected to the computer or not. */
export function canOpenComputerFolders(): boolean {
  return getRuntimeTarget() !== "mobile" && !isDesktopOnlyFeaturesHidden();
}

/**
 * Return true when running locally without a desktop/PC backend
 * (TS standalone OR mobile embedded local Python, excluding Remote PC).
 * Keeps `isStandaloneRuntimeActive()` strictly for TS standalone transport routing.
 */
export function isDesktopOnlyFeaturesHidden(): boolean {
  if (isStandaloneRuntimeActive()) {
    return true;
  }
  if (getRuntimeTarget() !== "mobile") {
    return false;
  }
  if (isRemotePcActive()) {
    return false;
  }
  const explicitBridge = getExplicitBridgeUrl();
  if (explicitBridge) {
    return isLoopbackBridgeUrl(explicitBridge);
  }
  return true;
}
