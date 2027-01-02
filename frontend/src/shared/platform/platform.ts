import { createBrowserPreviewPlatform } from "./browserPreviewPlatform";
import { createHttpPlatform } from "./httpPlatform";
import {
  getActiveRemoteEndpoint,
  getRemoteBridgeConfig,
  getRuntimeTarget,
  isRemotePcActive,
  isStandaloneRuntimeActive,
} from "./runtimeTarget";
import { createStandalonePlatform } from "./standalone";
import type { ShinsekaiPlatform } from "./types";

declare global {
  interface Window {
    __SHINSEKAI_IPC__?: ShinsekaiPlatform;
  }
}

let platform: ShinsekaiPlatform | null = null;
/** Which device the platform above talks to. */
let device = "";
const modeChangeListeners = new Set<() => void>();

export function onPlatformModeChange(listener: () => void): () => void {
  modeChangeListeners.add(listener);
  return () => {
    modeChangeListeners.delete(listener);
  };
}

export function resetPlatformForModeSwitch(): void {
  platform = null;
  for (const listener of modeChangeListeners) {
    listener();
  }
}

function bridgeBaseFromUrl() {
  const value = new URLSearchParams(window.location.search).get("shinsekai_bridge")?.trim();
  return value ?? "";
}

function bridgeTokenFromUrl() {
  const value = new URLSearchParams(window.location.search).get("shinsekai_bridge_token")?.trim();
  return value ?? "";
}

function createBridgeHttpPlatform(baseUrl: string, token: string) {
  return token ? createHttpPlatform(baseUrl, token) : createHttpPlatform(baseUrl);
}

export function resolveEffectiveRemoteBridge(): { apiBase: string; token: string } | null {
  if (!isRemotePcActive()) {
    return null;
  }
  const remote = getRemoteBridgeConfig();
  if (remote.transportType === "iroh") {
    const activeP2p = getActiveRemoteEndpoint();
    return activeP2p?.apiBase ? { apiBase: activeP2p.apiBase, token: activeP2p.token } : null;
  }
  if (remote.url) {
    return { apiBase: remote.url, token: remote.token };
  }
  return null;
}

/**
 * Whether requests go to another computer right now. A P2P link knows that itself; a LAN address has no
 * connection state, so there the caller's last request tells (`lastRequestFailed`).
 */
export function isRemoteBridgeLive(lastRequestFailed = false): boolean {
  if (!resolveEffectiveRemoteBridge()) {
    return false;
  }
  return getRemoteBridgeConfig().transportType === "iroh" || !lastRequestFailed;
}

export function resolvePlatformHttpUrl(pathOrUrl: string): string {
  if (!pathOrUrl.startsWith("/api/") || typeof window === "undefined") {
    return pathOrUrl;
  }
  const target = getRuntimeTarget();
  const remoteBridge = resolveEffectiveRemoteBridge();
  if (target === "mobile" && remoteBridge) {
    try {
      return new URL(pathOrUrl, remoteBridge.apiBase).toString();
    } catch {
      return pathOrUrl;
    }
  }
  const desktopBridge = bridgeBaseFromUrl();
  const httpBase = import.meta.env.VITE_SHINSEKAI_API_BASE?.trim();
  const explicitBase = desktopBridge || httpBase;
  if (explicitBase) {
    try {
      return new URL(pathOrUrl, explicitBase).toString();
    } catch {
      return pathOrUrl;
    }
  }
  if (remoteBridge) {
    try {
      return new URL(pathOrUrl, remoteBridge.apiBase).toString();
    } catch {
      return pathOrUrl;
    }
  }
  if (isStandaloneRuntimeActive()) {
    return pathOrUrl;
  }
  const sameOriginBridge =
    !import.meta.env.DEV && /^https?:$/.test(window.location.protocol) ? window.location.origin : "";
  if (!sameOriginBridge) {
    return pathOrUrl;
  }
  try {
    return new URL(pathOrUrl, sameOriginBridge).toString();
  } catch {
    return pathOrUrl;
  }
}

function identifyDevice(): string {
  if (!resolveEffectiveRemoteBridge()) {
    return "";
  }
  const { pcEndpointId, transportType, url } = getRemoteBridgeConfig();
  return transportType === "iroh" ? `p2p:${getActiveRemoteEndpoint()?.pcEndpointId || pcEndpointId}` : `lan:${url}`;
}

/** The computer the app works with, or "" for this device itself. The same again when a lost link is back. */
export function getPlatformDevice(): string {
  getPlatform();
  return device;
}

export function getPlatform(): ShinsekaiPlatform {
  if (!platform) {
    device = identifyDevice();
    const httpBase = import.meta.env.VITE_SHINSEKAI_API_BASE?.trim();
    const httpToken = import.meta.env.VITE_SHINSEKAI_BRIDGE_TOKEN?.trim() ?? "";
    const desktopBridge = bridgeBaseFromUrl();
    const desktopBridgeToken = bridgeTokenFromUrl();
    const target = getRuntimeTarget();
    const remoteBridge = resolveEffectiveRemoteBridge();
    const sameOriginBridge =
      !import.meta.env.DEV && /^https?:$/.test(window.location.protocol) ? window.location.origin : "";

    if (window.__SHINSEKAI_IPC__) {
      platform = window.__SHINSEKAI_IPC__;
    } else if (target === "mobile" && remoteBridge) {
      platform = createBridgeHttpPlatform(remoteBridge.apiBase, remoteBridge.token);
    } else if (desktopBridge) {
      platform = createBridgeHttpPlatform(desktopBridge, desktopBridgeToken);
    } else if (httpBase) {
      platform = createBridgeHttpPlatform(httpBase, httpToken);
    } else if (target === "toy") {
      platform = createStandalonePlatform({ target: "toy" });
    } else if (remoteBridge) {
      platform = createBridgeHttpPlatform(remoteBridge.apiBase, remoteBridge.token);
    } else if (isStandaloneRuntimeActive()) {
      platform = createStandalonePlatform({ target });
    } else if (sameOriginBridge) {
      platform = createBridgeHttpPlatform(sameOriginBridge, desktopBridgeToken);
    } else {
      platform = createBrowserPreviewPlatform();
    }
  }
  return platform;
}
