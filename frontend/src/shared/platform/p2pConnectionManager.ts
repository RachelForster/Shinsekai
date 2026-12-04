import { parseP2pCommandError, scanNativeQrCode, type P2pMobileConnectionStatus } from "../desktop/p2pApi";
import {
  BACKOFF_SCHEDULE_MS,
  BACKGROUND_PAUSE_AFTER_MS,
  DEFAULT_P2P_MANAGER_DEPS,
  MAX_FAST_RETRIES,
  P2P_ERROR_CODE_I18N,
  PEER_OFFLINE_PROBE_MS,
  bindP2pWindowListeners,
  buildRelayOverrideParams,
  defaultDeviceLabel,
  mapP2pErrorI18nKey,
  parsePairingUriMeta,
  type P2pConnectionSnapshot,
  type P2pConnectionState,
  type P2pManagerDeps,
} from "./p2pConnectionTypes";

export {
  P2P_ERROR_CODE_I18N,
  mapP2pErrorI18nKey,
  parsePairingUriMeta,
  type P2pConnectionSnapshot,
  type P2pConnectionState,
  type P2pManagerDeps,
};

export class P2pConnectionManager {
  private readonly deps: P2pManagerDeps;
  private readonly listeners = new Set<(snapshot: P2pConnectionSnapshot) => void>();
  private snapshot: P2pConnectionSnapshot;
  private initialized = false;
  private connectingPromise: Promise<P2pConnectionSnapshot> | null = null;
  private retryTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private backgroundPauseTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private pausedByBackground = false;
  private unlistenNative: (() => void) | null = null;
  private removeBrowserListeners: (() => void) | null = null;

  constructor(deps: Partial<P2pManagerDeps> = {}) {
    this.deps = { ...DEFAULT_P2P_MANAGER_DEPS, ...deps };
    const cfg = this.deps.getConfig();
    this.snapshot = {
      state: "idle",
      pathType: "unknown",
      rttMs: null,
      pcEndpointId: cfg.pcEndpointId ?? "",
      pcName: cfg.pcName ?? "",
      relayUrl: cfg.relayUrl ?? "",
      localBaseUrl: "",
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
      retryAttempt: 0,
      nextRetryAt: null,
      relayDataSaver: false,
    };
  }

  getSnapshot(): P2pConnectionSnapshot {
    return { ...this.snapshot };
  }

  isRelayDataSaverActive(): boolean {
    return this.snapshot.relayDataSaver;
  }

  subscribe(listener: (snapshot: P2pConnectionSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSnapshot(patch: Partial<P2pConnectionSnapshot>): P2pConnectionSnapshot {
    const nextState = patch.state ?? this.snapshot.state;
    const nextPath = patch.pathType ?? this.snapshot.pathType;
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      relayDataSaver: nextState === "connected" && nextPath === "relay",
    };
    const copy = { ...this.snapshot };
    for (const listener of this.listeners) {
      listener(copy);
    }
    return copy;
  }

  async initAutoConnect(): Promise<void> {
    if (!this.initialized) {
      this.initialized = true;
      if (this.deps.isAvailable()) {
        this.unlistenNative = await this.deps.subscribeMobileState((status) => {
          this.handleNativeStateEvent(status);
        });
      }
      this.bindBrowserEvents();
    }

    if (!this.deps.isAvailable()) {
      return;
    }

    const current = await this.deps.getMobileStatus().catch(() => null);
    if (current?.state === "connected" && current.localBaseUrl && current.localToken) {
      this.applyConnectedStatus(current);
      return;
    }

    const cfg = this.deps.getConfig();
    if (
      this.deps.getTarget() === "mobile" &&
      cfg.mode === "remote-pc" &&
      cfg.transportType === "iroh" &&
      Boolean(cfg.pcEndpointId?.trim()) &&
      cfg.autoConnect !== false &&
      !cfg.userDisconnected
    ) {
      void this.connectNow();
    }
  }

  dispose(): void {
    this.clearTimers();
    this.unlistenNative?.();
    this.unlistenNative = null;
    this.removeBrowserListeners?.();
    this.removeBrowserListeners = null;
    this.initialized = false;
  }

  async scanAndPair(deviceName = defaultDeviceLabel()): Promise<P2pConnectionSnapshot> {
    const scanned = await scanNativeQrCode();
    if (!scanned) {
      return this.getSnapshot();
    }
    return this.pairWithUri(scanned, deviceName);
  }

  async pairWithUri(uri: string, deviceName = defaultDeviceLabel()): Promise<P2pConnectionSnapshot> {
    this.clearTimers();
    this.pausedByBackground = false;
    const meta = parsePairingUriMeta(uri);
    const cfg = this.deps.getConfig();
    const overrideParams = buildRelayOverrideParams(cfg);

    this.emitSnapshot({
      state: "connecting",
      pcEndpointId: meta.pcEndpointId ?? this.snapshot.pcEndpointId,
      pcName: meta.pcName ?? this.snapshot.pcName,
      relayUrl: meta.relayUrl ?? this.snapshot.relayUrl,
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
      retryAttempt: 0,
      nextRetryAt: null,
    });

    try {
      const status = await this.deps.pairMobile({
        uri,
        deviceName,
        ...overrideParams,
      });
      this.deps.saveConfig({
        mode: "remote-pc",
        transportType: "iroh",
        pcEndpointId: status.pcEndpointId ?? meta.pcEndpointId ?? "",
        pcName: status.pcName ?? meta.pcName ?? "",
        relayUrl: status.relayUrl ?? meta.relayUrl ?? "",
        lanHint: meta.lanHint ?? "",
        autoConnect: true,
        userDisconnected: false,
      });
      return this.applyConnectedStatus(status);
    } catch (error) {
      const parsed = parseP2pCommandError(error);
      const code = parsed.errorCode ?? "PAIR_CODE_INVALID";
      const revoked = code === "DEVICE_REVOKED";
      return this.emitSnapshot({
        state: revoked ? "auth_revoked" : "idle",
        errorCode: code,
        errorI18nKey: mapP2pErrorI18nKey(code),
        errorMessage: parsed.message,
      });
    }
  }

  async connectNow(deviceName = defaultDeviceLabel()): Promise<P2pConnectionSnapshot> {
    if (this.connectingPromise) {
      return this.connectingPromise;
    }
    this.clearTimers();
    this.pausedByBackground = false;
    this.connectingPromise = this.runConnectAttempt(deviceName).finally(() => {
      this.connectingPromise = null;
    });
    return this.connectingPromise;
  }

  async disconnectManual(): Promise<P2pConnectionSnapshot> {
    this.clearTimers();
    this.pausedByBackground = false;
    this.deps.saveConfig({ userDisconnected: true });
    const prevEndpoint = this.deps.getActiveEndpoint();
    this.deps.clearActiveEndpoint();
    if (this.deps.isAvailable()) {
      await this.deps.disconnectMobile().catch(() => null);
    }
    if (prevEndpoint) {
      this.deps.resetPlatform();
    }
    return this.emitSnapshot({
      state: "idle",
      pathType: "unknown",
      rttMs: null,
      localBaseUrl: "",
      retryAttempt: 0,
      nextRetryAt: null,
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
    });
  }

  async unbind(): Promise<P2pConnectionSnapshot> {
    this.clearTimers();
    this.pausedByBackground = false;
    this.deps.clearActiveEndpoint();
    if (this.deps.isAvailable()) {
      await this.deps.disconnectMobile().catch(() => null);
    }
    this.deps.saveConfig({
      mode: "standalone",
      transportType: "lan",
      url: "",
      token: "",
      pcEndpointId: "",
      pcName: "",
      relayUrl: "",
      lanHint: "",
      userDisconnected: false,
    });
    this.deps.resetPlatform();
    return this.emitSnapshot({
      state: "idle",
      pathType: "unknown",
      rttMs: null,
      pcEndpointId: "",
      pcName: "",
      relayUrl: "",
      localBaseUrl: "",
      retryAttempt: 0,
      nextRetryAt: null,
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
    });
  }

  private async runConnectAttempt(deviceName: string): Promise<P2pConnectionSnapshot> {
    const cfg = this.deps.getConfig();
    const pcEndpointId = cfg.pcEndpointId?.trim() ?? "";
    if (!pcEndpointId) {
      return this.emitSnapshot({ state: "idle" });
    }

    this.deps.saveConfig({ userDisconnected: false });

    if (cfg.lanHint?.trim()) {
      this.emitSnapshot({
        state: "discovering",
        pcEndpointId,
        pcName: cfg.pcName ?? "",
        relayUrl: cfg.relayUrl ?? "",
        errorCode: null,
        errorI18nKey: null,
        errorMessage: null,
      });
      await this.deps.probeLanHealth(cfg.lanHint.trim());
    }

    this.emitSnapshot({
      state: "connecting",
      pcEndpointId,
      pcName: cfg.pcName ?? "",
      relayUrl: cfg.relayUrl ?? "",
    });

    try {
      const status = await this.deps.connectMobile({
        pcEndpointId,
        relayUrl: cfg.relayUrl ?? "",
        deviceName,
        ...buildRelayOverrideParams(cfg),
      });
      return this.applyConnectedStatus(status);
    } catch (error) {
      const parsed = parseP2pCommandError(error);
      const code = parsed.errorCode ?? "PEER_OFFLINE";
      if (code === "DEVICE_REVOKED") {
        this.clearTimers();
        this.deps.clearActiveEndpoint();
        return this.emitSnapshot({
          state: "auth_revoked",
          localBaseUrl: "",
          errorCode: code,
          errorI18nKey: mapP2pErrorI18nKey(code),
          errorMessage: parsed.message,
          nextRetryAt: null,
        });
      }
      return this.scheduleReconnect(code, parsed.message);
    }
  }

  private applyConnectedStatus(status: P2pMobileConnectionStatus): P2pConnectionSnapshot {
    const base = status.localBaseUrl ?? "";
    const tok = status.localToken ?? "";
    const prev = this.deps.getActiveEndpoint();
    if (base && tok) {
      this.deps.setActiveEndpoint({
        apiBase: base,
        token: tok,
        pathType: status.pathType,
      });
      if (!prev || prev.apiBase !== base || prev.token !== tok) {
        this.deps.resetPlatform();
      }
    }
    return this.emitSnapshot({
      state: "connected",
      pathType: status.pathType,
      rttMs: status.rttMs,
      pcEndpointId: status.pcEndpointId ?? this.snapshot.pcEndpointId,
      pcName: status.pcName ?? this.snapshot.pcName,
      relayUrl: status.relayUrl ?? this.snapshot.relayUrl,
      localBaseUrl: base,
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
      retryAttempt: 0,
      nextRetryAt: null,
    });
  }

  private handleNativeStateEvent(status: P2pMobileConnectionStatus): void {
    if (status.state === "connected" && status.localBaseUrl && status.localToken) {
      this.clearTimers();
      this.applyConnectedStatus(status);
      return;
    }
    if (status.state === "auth_revoked" || status.errorCode === "DEVICE_REVOKED") {
      this.clearTimers();
      const hadActive = Boolean(this.deps.getActiveEndpoint());
      this.deps.clearActiveEndpoint();
      if (hadActive) {
        this.deps.resetPlatform();
      }
      this.emitSnapshot({
        state: "auth_revoked",
        localBaseUrl: "",
        rttMs: null,
        errorCode: status.errorCode ?? "DEVICE_REVOKED",
        errorI18nKey: "remoteP2p.error.deviceRevoked",
        errorMessage: status.errorMessage,
        nextRetryAt: null,
      });
      return;
    }
    if (status.state === "disconnected") {
      const hadActive = Boolean(this.deps.getActiveEndpoint());
      this.deps.clearActiveEndpoint();
      if (hadActive) {
        this.deps.resetPlatform();
      }
      const cfg = this.deps.getConfig();
      if (
        cfg.mode === "remote-pc" &&
        cfg.transportType === "iroh" &&
        cfg.autoConnect !== false &&
        !cfg.userDisconnected
      ) {
        void this.scheduleReconnect(status.errorCode ?? "PEER_OFFLINE", status.errorMessage);
      } else {
        this.emitSnapshot({
          state: "idle",
          localBaseUrl: "",
          rttMs: null,
          errorCode: status.errorCode,
          errorI18nKey: mapP2pErrorI18nKey(status.errorCode),
          errorMessage: status.errorMessage,
        });
      }
      return;
    }
    if (status.state === "connecting" || status.state === "authenticating") {
      this.emitSnapshot({ state: status.state });
    }
  }

  private scheduleReconnect(errorCode: string, errorMessage: string | null): P2pConnectionSnapshot {
    const cfg = this.deps.getConfig();
    if (cfg.userDisconnected || cfg.autoConnect === false || cfg.mode !== "remote-pc") {
      return this.emitSnapshot({
        state: "idle",
        localBaseUrl: "",
        errorCode,
        errorI18nKey: mapP2pErrorI18nKey(errorCode),
        errorMessage,
        nextRetryAt: null,
      });
    }

    const attempt = this.snapshot.retryAttempt + 1;
    const isOfflineMode = attempt > MAX_FAST_RETRIES;
    const baseDelay = isOfflineMode
      ? PEER_OFFLINE_PROBE_MS
      : BACKOFF_SCHEDULE_MS[Math.min(attempt - 1, BACKOFF_SCHEDULE_MS.length - 1)];
    const jitterFactor = isOfflineMode ? 1 : 0.75 + this.deps.random() * 0.5;
    const delayMs = Math.max(250, Math.round(baseDelay * jitterFactor));
    const nextRetryAt = this.deps.now() + delayMs;

    this.clearRetryTimer();
    this.retryTimer = globalThis.setTimeout(() => {
      this.retryTimer = null;
      void this.connectNow();
    }, delayMs);

    return this.emitSnapshot({
      state: isOfflineMode ? "peer_offline" : "reconnecting",
      localBaseUrl: "",
      rttMs: null,
      errorCode,
      errorI18nKey: mapP2pErrorI18nKey(errorCode),
      errorMessage,
      retryAttempt: attempt,
      nextRetryAt,
    });
  }

  private bindBrowserEvents(): void {
    this.removeBrowserListeners = bindP2pWindowListeners(
      () => {
        if (this.snapshot.state === "reconnecting" || this.snapshot.state === "peer_offline") {
          void this.connectNow();
        }
      },
      () => {
        if (this.backgroundPauseTimer == null) {
          this.backgroundPauseTimer = globalThis.setTimeout(() => {
            this.backgroundPauseTimer = null;
            if (this.retryTimer !== null) {
              this.clearRetryTimer();
              this.pausedByBackground = true;
            }
          }, BACKGROUND_PAUSE_AFTER_MS);
        }
      },
      () => {
        if (this.backgroundPauseTimer !== null) {
          globalThis.clearTimeout(this.backgroundPauseTimer);
          this.backgroundPauseTimer = null;
        }
        if (
          this.pausedByBackground ||
          this.snapshot.state === "reconnecting" ||
          this.snapshot.state === "peer_offline"
        ) {
          this.pausedByBackground = false;
          void this.connectNow();
        }
      },
    );
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      globalThis.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearRetryTimer();
    if (this.backgroundPauseTimer !== null) {
      globalThis.clearTimeout(this.backgroundPauseTimer);
      this.backgroundPauseTimer = null;
    }
  }
}

export const p2pConnectionManager = new P2pConnectionManager();
