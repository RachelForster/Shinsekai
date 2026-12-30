import { vi } from "vitest";

import type { P2pMobileConnectionStatus } from "../../../shared/desktop/p2pApi";
import type { P2pManagerDeps } from "../../../shared/platform/p2pConnectionManager";
import type { ActiveRemoteEndpoint, RemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";

export const connectedStatus: P2pMobileConnectionStatus = {
  state: "connected",
  pathType: "direct",
  rttMs: 12,
  localBaseUrl: "http://127.0.0.1:50002",
  localToken: "proxy-tok",
  pcEndpointId: "pc-endpoint-001",
  pcName: "Studio PC",
  relayUrl: null,
  errorCode: null,
  errorMessage: null,
};

/** A paired phone whose native side only does what the test tells it to. */
export function makeFakeDeps(initialConfig: Partial<RemoteBridgeConfig> = {}) {
  let cfg: RemoteBridgeConfig = {
    mode: "remote-pc",
    url: "",
    token: "",
    transportType: "iroh",
    pcEndpointId: "pc-endpoint-001",
    pcName: "Studio PC",
    relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
    lanHint: "192.168.1.50:8787",
    autoConnect: true,
    userDisconnected: false,
    ...initialConfig,
  };
  let activeEndpoint: ActiveRemoteEndpoint | null = null;
  let mobileListener: ((status: P2pMobileConnectionStatus) => void) | null = null;
  let currentNow = 10_000;

  const pairMobile = vi.fn<P2pManagerDeps["pairMobile"]>();
  const connectMobile = vi.fn<P2pManagerDeps["connectMobile"]>();
  const disconnectMobile = vi.fn<P2pManagerDeps["disconnectMobile"]>().mockResolvedValue({
    state: "idle",
    pathType: "unknown",
    rttMs: null,
    localBaseUrl: null,
    localToken: null,
    pcEndpointId: null,
    pcName: null,
    relayUrl: null,
    errorCode: null,
    errorMessage: null,
  });
  const getMobileStatus = vi.fn<P2pManagerDeps["getMobileStatus"]>().mockResolvedValue({
    state: "idle",
    pathType: "unknown",
    rttMs: null,
    localBaseUrl: null,
    localToken: null,
    pcEndpointId: null,
    pcName: null,
    relayUrl: null,
    errorCode: null,
    errorMessage: null,
  });
  const probeLanHealth = vi.fn<P2pManagerDeps["probeLanHealth"]>().mockResolvedValue(false);
  const resetPlatform = vi.fn();
  const startKeepalive = vi.fn<P2pManagerDeps["startKeepalive"]>();
  const stopKeepalive = vi.fn<P2pManagerDeps["stopKeepalive"]>();
  const keepTimersInBackground = vi.fn<P2pManagerDeps["keepTimersInBackground"]>().mockReturnValue(false);

  const deps: P2pManagerDeps = {
    isAvailable: () => true,
    getTarget: () => "mobile",
    getConfig: () => ({ ...cfg }),
    saveConfig: (patch) => {
      cfg = { ...cfg, ...patch };
      return { ...cfg };
    },
    setActiveEndpoint: (endpoint) => {
      activeEndpoint = endpoint;
    },
    getActiveEndpoint: () => activeEndpoint,
    clearActiveEndpoint: () => {
      activeEndpoint = null;
    },
    resetPlatform,
    pairMobile,
    connectMobile,
    disconnectMobile,
    getMobileStatus,
    subscribeMobileState: async (listener) => {
      mobileListener = listener;
      return () => {
        mobileListener = null;
      };
    },
    probeLanHealth,
    startKeepalive,
    stopKeepalive,
    keepTimersInBackground,
    now: () => currentNow,
    random: () => 0.5, // zero jitter (1.0x multiplier)
  };

  return {
    deps,
    getConfig: () => cfg,
    getActiveEndpoint: () => activeEndpoint,
    setActiveEndpoint: deps.setActiveEndpoint,
    emitNativeState: (status: P2pMobileConnectionStatus) => mobileListener?.(status),
    advanceNow: (ms: number) => {
      currentNow += ms;
    },
    pairMobile,
    connectMobile,
    disconnectMobile,
    getMobileStatus,
    probeLanHealth,
    resetPlatform,
    startKeepalive,
    stopKeepalive,
    keepTimersInBackground,
  };
}
