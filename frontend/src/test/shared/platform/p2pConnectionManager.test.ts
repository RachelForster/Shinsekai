import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { P2pMobileConnectionStatus } from "../../../shared/desktop/p2pApi";
import { P2pConnectionManager, type P2pManagerDeps } from "../../../shared/platform/p2pConnectionManager";
import type { ActiveRemoteEndpoint, RemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";

function makeFakeDeps(initialConfig: Partial<RemoteBridgeConfig> = {}) {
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

describe("P2pConnectionManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("auto-connects on mobile launch, probes LAN hint, and activates relay data saver", async () => {
    const harness = makeFakeDeps();
    harness.connectMobile.mockResolvedValue({
      state: "connected",
      pathType: "relay",
      rttMs: 48,
      localBaseUrl: "http://127.0.0.1:50001",
      localToken: "proxy-tok",
      pcEndpointId: "pc-endpoint-001",
      pcName: "Studio PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      errorCode: null,
      errorMessage: null,
    });

    const mgr = new P2pConnectionManager(harness.deps);
    const states: string[] = [];
    mgr.subscribe((snap) => states.push(snap.state));

    await mgr.initAutoConnect();
    await vi.runAllTicks();
    await Promise.resolve();

    expect(harness.probeLanHealth).toHaveBeenCalledWith("192.168.1.50:8787");
    expect(harness.connectMobile).toHaveBeenCalledTimes(1);
    expect(states).toContain("discovering");
    expect(states).toContain("connecting");
    expect(mgr.getSnapshot().state).toBe("connected");
    expect(mgr.isRelayDataSaverActive()).toBe(true);
    expect(harness.getActiveEndpoint()).toEqual({
      apiBase: "http://127.0.0.1:50001",
      token: "proxy-tok",
      pathType: "relay",
    });
    expect(harness.resetPlatform).toHaveBeenCalledTimes(1);
    mgr.dispose();
  });

  it("respects userDisconnected on initAutoConnect", async () => {
    const harness = makeFakeDeps({ userDisconnected: true });
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.initAutoConnect();
    expect(harness.connectMobile).not.toHaveBeenCalled();
    mgr.dispose();
  });

  it("pairs from shinsekai://pair URI and saves config", async () => {
    const harness = makeFakeDeps({ mode: "standalone", pcEndpointId: "" });
    harness.pairMobile.mockResolvedValue({
      state: "connected",
      pathType: "direct",
      rttMs: 9,
      localBaseUrl: "http://127.0.0.1:50123",
      localToken: "pair-tok",
      pcEndpointId: "pc-eid-999",
      pcName: "Living Room PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      errorCode: null,
      errorMessage: null,
    });
    const mgr = new P2pConnectionManager(harness.deps);
    const uri =
      "shinsekai://pair?v=1&eid=pc-eid-999&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F&code=123456&exp=1999999999&lan=192.168.1.8:8787&name=Living%20Room%20PC";

    const res = await mgr.pairWithUri(uri, "Pixel 9");
    expect(res.state).toBe("connected");
    expect(res.relayDataSaver).toBe(false);
    expect(harness.getConfig()).toMatchObject({
      mode: "remote-pc",
      transportType: "iroh",
      pcEndpointId: "pc-eid-999",
      pcName: "Living Room PC",
      lanHint: "192.168.1.8:8787",
      autoConnect: true,
      userDisconnected: false,
    });
    mgr.dispose();
  });

  it("backs off exponentially for 5 retries then enters 60s peer_offline probing", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    harness.connectMobile.mockRejectedValue("[PEER_OFFLINE] PC did not respond");
    const mgr = new P2pConnectionManager(harness.deps);

    await mgr.connectNow();
    expect(mgr.getSnapshot().state).toBe("reconnecting");
    expect(mgr.getSnapshot().retryAttempt).toBe(1);
    expect(mgr.getSnapshot().errorI18nKey).toBe("remoteP2p.error.peerOffline");

    // Exhaust attempts 2..5 (delays 2s, 4s, 8s, 16s).
    for (const [expectedAttempt, delay] of [
      [2, 1000],
      [3, 2000],
      [4, 4000],
      [5, 8000],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay);
      expect(mgr.getSnapshot().retryAttempt).toBe(expectedAttempt);
      expect(mgr.getSnapshot().state).toBe("reconnecting");
    }

    // Attempt 6 after 16s enters peer_offline with 60s schedule.
    await vi.advanceTimersByTimeAsync(16_000);
    expect(mgr.getSnapshot().retryAttempt).toBe(6);
    expect(mgr.getSnapshot().state).toBe("peer_offline");
    expect(mgr.getSnapshot().nextRetryAt! - harness.deps.now()).toBe(60_000);

    // Next online event reconnects immediately and clears retry counter on success.
    harness.connectMobile.mockResolvedValueOnce({
      state: "connected",
      pathType: "direct",
      rttMs: 12,
      localBaseUrl: "http://127.0.0.1:50200",
      localToken: "ok-tok",
      pcEndpointId: "pc-endpoint-001",
      pcName: "Studio PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      errorCode: null,
      errorMessage: null,
    });
    await mgr.initAutoConnect();
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    await Promise.resolve();

    expect(mgr.getSnapshot().state).toBe("connected");
    expect(mgr.getSnapshot().retryAttempt).toBe(0);
    mgr.dispose();
  });

  it("halts reconnects permanently when native layer reports DEVICE_REVOKED", async () => {
    const harness = makeFakeDeps();
    harness.connectMobile.mockResolvedValue({
      state: "connected",
      pathType: "direct",
      rttMs: 10,
      localBaseUrl: "http://127.0.0.1:50002",
      localToken: "tok",
      pcEndpointId: "pc-endpoint-001",
      pcName: "Studio PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      errorCode: null,
      errorMessage: null,
    });
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.initAutoConnect();
    await mgr.connectNow();

    harness.emitNativeState({
      state: "auth_revoked",
      pathType: "unknown",
      rttMs: null,
      localBaseUrl: null,
      localToken: null,
      pcEndpointId: "pc-endpoint-001",
      pcName: "Studio PC",
      relayUrl: null,
      errorCode: "DEVICE_REVOKED",
      errorMessage: "Revoked",
    });

    expect(mgr.getSnapshot().state).toBe("auth_revoked");
    expect(mgr.getSnapshot().errorI18nKey).toBe("remoteP2p.error.deviceRevoked");
    expect(harness.getActiveEndpoint()).toBeNull();
    expect(harness.getConfig().revoked).toBe(true);
    expect(harness.getConfig().autoConnect).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    mgr.dispose();

    // Restarting with persisted config must stay auth_revoked and avoid reconnecting until re-paired.
    harness.connectMobile.mockClear();
    const restarted = new P2pConnectionManager(harness.deps);
    await restarted.initAutoConnect();
    expect(restarted.getSnapshot().state).toBe("auth_revoked");
    expect(harness.connectMobile).not.toHaveBeenCalled();

    harness.pairMobile.mockResolvedValueOnce({
      state: "connected",
      pathType: "direct",
      rttMs: 8,
      localBaseUrl: "http://127.0.0.1:50009",
      localToken: "new-tok",
      pcEndpointId: "pc-endpoint-002",
      pcName: "Studio PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      errorCode: null,
      errorMessage: null,
    });
    const rePaired = await restarted.pairWithUri(
      "shinsekai://pair?v=1&eid=pc-endpoint-002&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F&code=12345678&exp=1999999999",
    );
    expect(rePaired.state).toBe("connected");
    expect(harness.getConfig().revoked).toBe(false);
    expect(harness.getConfig().autoConnect).toBe(true);
    restarted.dispose();
  });

  it("persists revocation when connectNow rejects with DEVICE_REVOKED", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    harness.connectMobile.mockRejectedValue("[DEVICE_REVOKED] Not authorized");
    const mgr = new P2pConnectionManager(harness.deps);

    const snap = await mgr.connectNow();
    expect(snap.state).toBe("auth_revoked");
    expect(harness.getConfig().revoked).toBe(true);
    expect(harness.getConfig().autoConnect).toBe(false);
    mgr.dispose();
  });

  it("supports manual disconnect and full unbind", async () => {
    const harness = makeFakeDeps();
    harness.setActiveEndpoint({ apiBase: "http://127.0.0.1:50011", token: "tok", pathType: "direct" });
    const mgr = new P2pConnectionManager(harness.deps);

    await mgr.disconnectManual();
    expect(harness.getConfig().userDisconnected).toBe(true);
    expect(harness.getActiveEndpoint()).toBeNull();
    expect(mgr.getSnapshot().state).toBe("idle");

    await mgr.unbind();
    expect(harness.getConfig().mode).toBe("standalone");
    expect(harness.getConfig().pcEndpointId).toBe("");
    expect(mgr.getSnapshot().pcEndpointId).toBe("");
    mgr.dispose();
  });

  it("cancels pending retry timers and suppresses auto-reconnect when setAutoConnect(false) is called", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    harness.connectMobile.mockRejectedValue("[PEER_OFFLINE] PC offline");
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.initAutoConnect();
    await mgr.connectNow();

    expect(mgr.getSnapshot().state).toBe("reconnecting");
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    const updated = mgr.setAutoConnect(false);
    expect(updated.state).toBe("idle");
    expect(harness.getConfig().autoConnect).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    const callsBeforeEvents = harness.connectMobile.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event("online"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();

    expect(harness.connectMobile).toHaveBeenCalledTimes(callsBeforeEvents);
    mgr.dispose();
  });

  it("starts the Android keepalive on connect and stops it when the session ends", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    harness.connectMobile.mockResolvedValue({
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
    });
    const mgr = new P2pConnectionManager(harness.deps);

    await mgr.connectNow();
    expect(harness.startKeepalive).toHaveBeenCalledWith("direct", "Studio PC");
    expect(harness.stopKeepalive).not.toHaveBeenCalled();

    await mgr.disconnectManual();
    expect(harness.stopKeepalive).toHaveBeenCalledTimes(1);
    mgr.dispose();
  });

  it("stops the keepalive when the link drops and no reconnect will follow", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    const connected: P2pMobileConnectionStatus = {
      state: "connected",
      pathType: "relay",
      rttMs: 40,
      localBaseUrl: "http://127.0.0.1:50002",
      localToken: "proxy-tok",
      pcEndpointId: "pc-endpoint-001",
      pcName: "Studio PC",
      relayUrl: null,
      errorCode: null,
      errorMessage: null,
    };
    harness.connectMobile.mockResolvedValue(connected);
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.initAutoConnect();
    await mgr.connectNow();
    expect(harness.startKeepalive).toHaveBeenCalled();

    mgr.setAutoConnect(false);
    harness.emitNativeState({ ...connected, state: "disconnected", localBaseUrl: null, localToken: null });

    expect(harness.stopKeepalive).toHaveBeenCalledTimes(1);
    expect(mgr.getSnapshot().state).toBe("idle");
    mgr.dispose();
  });

  it("ignores a connect result that lands after the session was ended", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    let resolveConnect: (status: P2pMobileConnectionStatus) => void = () => undefined;
    harness.connectMobile.mockReturnValue(new Promise((resolve) => (resolveConnect = resolve)));
    const mgr = new P2pConnectionManager(harness.deps);

    const pending = mgr.connectNow();
    await vi.advanceTimersByTimeAsync(0);
    await mgr.disconnectManual();
    resolveConnect({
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
    });
    await pending;

    expect(harness.startKeepalive).not.toHaveBeenCalled();
    expect(harness.getActiveEndpoint()).toBeNull();
    expect(mgr.getSnapshot().state).toBe("idle");
    mgr.dispose();
  });

  it("skips the background pause timer only while the native keepalive is running", async () => {
    const harness = makeFakeDeps({ userDisconnected: true });
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.initAutoConnect();
    const hide = () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    };

    harness.keepTimersInBackground.mockReturnValue(true);
    hide();
    expect(vi.getTimerCount()).toBe(0);

    harness.keepTimersInBackground.mockReturnValue(false);
    hide();
    expect(vi.getTimerCount()).toBe(1);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    mgr.dispose();
  });

  it("switchToLanOrStandalone clears active endpoint, disconnects native P2P, cancels timers, and resets platform", async () => {
    const harness = makeFakeDeps({ lanHint: "" });
    harness.setActiveEndpoint({ apiBase: "http://127.0.0.1:50088", token: "p2p-tok", pathType: "direct" });
    harness.connectMobile.mockRejectedValue("[PEER_OFFLINE] PC offline");
    const mgr = new P2pConnectionManager(harness.deps);
    await mgr.connectNow();
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    const snap = await mgr.switchToLanOrStandalone({
      mode: "remote-pc",
      url: "http://192.168.1.9:8787",
      token: "lan-tok",
    });

    expect(snap.state).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
    expect(harness.getActiveEndpoint()).toBeNull();
    expect(harness.disconnectMobile).toHaveBeenCalledTimes(1);
    expect(harness.resetPlatform).toHaveBeenCalledTimes(1);
    expect(harness.getConfig()).toMatchObject({
      mode: "remote-pc",
      transportType: "lan",
      url: "http://192.168.1.9:8787",
      token: "lan-tok",
      userDisconnected: true,
    });
    mgr.dispose();
  });
});
