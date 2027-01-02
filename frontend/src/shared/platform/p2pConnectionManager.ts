import { parseP2pCommandError, scanNativeQrCode, type P2pMobileConnectionStatus } from "../desktop/p2pApi";
import type { MobileConnectionMode } from "./runtimeTarget";
import {
  BACKGROUND_PAUSE_AFTER_MS,
  DEFAULT_P2P_MANAGER_DEPS,
  IDLE_RESET_SNAPSHOT_PATCH,
  P2P_ERROR_CODE_I18N,
  bindP2pWindowListeners,
  buildConnectedSnapshotPatch,
  buildRelayOverrideParams,
  buildRevokedSnapshotPatch,
  canAutoReconnectP2p,
  computeP2pRetryTiming,
  createInitialP2pSnapshot,
  defaultDeviceLabel,
  isP2pReconnectSuppressed,
  isPersistedRevokedConfig,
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
  /** Bumped whenever a session ends so a connect attempt that resolves afterwards cannot revive it. */
  private sessionGeneration = 0;
  private connectingGeneration = 0;
  /** The user has left the computer: a dial still under way may yet report that it got through. */
  private linkDropped = false;
  private unlistenNative: (() => void) | null = null;
  private removeBrowserListeners: (() => void) | null = null;

  constructor(deps: Partial<P2pManagerDeps> = {}) {
    this.deps = { ...DEFAULT_P2P_MANAGER_DEPS, ...deps };
    this.snapshot = createInitialP2pSnapshot(this.deps.getConfig());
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
    if (isPersistedRevokedConfig(cfg)) {
      this.handleDeviceRevoked("DEVICE_REVOKED", this.snapshot.errorMessage);
      return;
    }
    if (this.deps.getTarget() === "mobile" && canAutoReconnectP2p(cfg)) {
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
    this.linkDropped = false;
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
        revoked: false,
      });
      return this.applyConnectedStatus(status);
    } catch (error) {
      const parsed = parseP2pCommandError(error);
      const code = parsed.errorCode ?? "PAIR_CODE_INVALID";
      if (code === "DEVICE_REVOKED") {
        return this.handleDeviceRevoked(code, parsed.message);
      }
      return this.emitSnapshot({
        state: "idle",
        errorCode: code,
        errorI18nKey: mapP2pErrorI18nKey(code),
        errorMessage: parsed.message,
      });
    }
  }

  async connectNow(deviceName = defaultDeviceLabel()): Promise<P2pConnectionSnapshot> {
    const running = this.connectingPromise;
    if (running) {
      const generation = this.sessionGeneration;
      if (this.connectingGeneration === generation) return running;
      // That try was called off, but the native side still finishes it. The next one has to wait for that.
      this.emitSnapshot({ state: "connecting" });
      await running.catch(() => undefined);
      return generation === this.sessionGeneration ? this.connectNow(deviceName) : this.getSnapshot();
    }
    this.connectingGeneration = this.sessionGeneration;
    this.clearTimers();
    this.pausedByBackground = false;
    this.linkDropped = false;
    this.connectingPromise = this.runConnectAttempt(deviceName).finally(() => {
      this.connectingPromise = null;
    });
    return this.connectingPromise;
  }

  setAutoConnect(enabled: boolean): P2pConnectionSnapshot {
    this.deps.saveConfig({ autoConnect: enabled });
    if (enabled) return this.getSnapshot();
    if (this.snapshot.state === "reconnecting" || this.snapshot.state === "peer_offline") {
      // Retries stop here, so nothing is left for the keepalive service to protect.
      this.endSession();
      return this.emitSnapshot({ state: "idle", nextRetryAt: null, retryAttempt: 0 });
    }
    this.clearTimers();
    this.pausedByBackground = false;
    return this.getSnapshot();
  }

  async switchToLanOrStandalone(params: {
    mode: MobileConnectionMode;
    url: string;
    token: string;
  }): Promise<P2pConnectionSnapshot> {
    await this.dropLink();
    this.deps.saveConfig({
      mode: params.mode,
      transportType: "lan",
      url: params.url,
      token: params.token,
      userDisconnected: true,
    });
    this.deps.resetPlatform();
    return this.emitSnapshot(IDLE_RESET_SNAPSHOT_PATCH);
  }

  async disconnectManual(): Promise<P2pConnectionSnapshot> {
    this.deps.saveConfig({ userDisconnected: true });
    if (await this.dropLink()) {
      this.deps.resetPlatform();
    }
    // The screen was told before the native side hung up; by now the next try may be under way.
    return this.getSnapshot();
  }

  async unbind(): Promise<P2pConnectionSnapshot> {
    await this.dropLink();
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
      revoked: false,
    });
    this.deps.resetPlatform();
    return this.emitSnapshot({
      ...IDLE_RESET_SNAPSHOT_PATCH,
      pcEndpointId: "",
      pcName: "",
      relayUrl: "",
    });
  }

  /**
   * Lets go of the computer; resolves to whether one was in use. The native side finishes a dial before it hangs up,
   * which can take half a minute, so the screen is told at once and what that dial reports is ignored.
   */
  private async dropLink(): Promise<boolean> {
    this.endSession();
    this.linkDropped = true;
    const hadEndpoint = Boolean(this.deps.getActiveEndpoint());
    this.deps.clearActiveEndpoint();
    this.emitSnapshot(IDLE_RESET_SNAPSHOT_PATCH);
    if (this.deps.isAvailable()) {
      await this.deps.disconnectMobile().catch(() => null);
    }
    return hadEndpoint;
  }

  private async runConnectAttempt(deviceName: string): Promise<P2pConnectionSnapshot> {
    const cfg = this.deps.getConfig();
    const pcEndpointId = cfg.pcEndpointId?.trim() ?? "";
    if (!pcEndpointId) {
      return this.emitSnapshot({ state: "idle" });
    }

    this.deps.saveConfig({ mode: "remote-pc", transportType: "iroh", userDisconnected: false });
    const generation = this.sessionGeneration;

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
      if (generation !== this.sessionGeneration) return this.getSnapshot();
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
      return generation === this.sessionGeneration ? this.applyConnectedStatus(status) : this.getSnapshot();
    } catch (error) {
      if (generation !== this.sessionGeneration) return this.getSnapshot();
      const parsed = parseP2pCommandError(error);
      const code = parsed.errorCode ?? "PEER_OFFLINE";
      if (code === "DEVICE_REVOKED") {
        return this.handleDeviceRevoked(code, parsed.message);
      }
      return this.scheduleReconnect(code, parsed.message);
    }
  }

  private applyConnectedStatus(status: P2pMobileConnectionStatus): P2pConnectionSnapshot {
    const base = status.localBaseUrl ?? "";
    const tok = status.localToken ?? "";
    const prev = this.deps.getActiveEndpoint();
    if (base && tok) {
      const { pathType, pcEndpointId } = status;
      this.deps.setActiveEndpoint({ apiBase: base, token: tok, pathType, pcEndpointId });
      if (!prev || prev.apiBase !== base || prev.token !== tok) {
        this.deps.resetPlatform();
      }
      this.deps.startKeepalive(status.pathType, status.pcName ?? this.snapshot.pcName ?? "");
    }
    return this.emitSnapshot(buildConnectedSnapshotPatch(status, this.snapshot));
  }

  private handleNativeStateEvent(status: P2pMobileConnectionStatus): void {
    const revoked = status.state === "auth_revoked" || status.errorCode === "DEVICE_REVOKED";
    if (this.linkDropped && !revoked) return;
    if (status.state === "connected" && status.localBaseUrl && status.localToken) {
      this.clearTimers();
      this.applyConnectedStatus(status);
      return;
    }
    if (revoked) {
      this.handleDeviceRevoked(status.errorCode ?? "DEVICE_REVOKED", status.errorMessage);
      return;
    }
    if (status.state === "disconnected") {
      const hadActive = Boolean(this.deps.getActiveEndpoint());
      this.deps.clearActiveEndpoint();
      if (hadActive) {
        this.deps.resetPlatform();
      }
      if (canAutoReconnectP2p(this.deps.getConfig())) {
        void this.scheduleReconnect(status.errorCode ?? "PEER_OFFLINE", status.errorMessage);
      } else {
        this.settleWithoutReconnect(status.errorCode, status.errorMessage);
      }
      return;
    }
    if (status.state === "connecting" || status.state === "authenticating") {
      this.emitSnapshot({ state: status.state });
    }
  }

  private handleDeviceRevoked(errorCode: string, errorMessage: string | null): P2pConnectionSnapshot {
    this.endSession();
    const hadActive = Boolean(this.deps.getActiveEndpoint());
    this.deps.clearActiveEndpoint();
    this.deps.saveConfig({ autoConnect: false, revoked: true });
    if (hadActive) {
      this.deps.resetPlatform();
    }
    return this.emitSnapshot(buildRevokedSnapshotPatch(errorCode, errorMessage));
  }

  private scheduleReconnect(errorCode: string, errorMessage: string | null): P2pConnectionSnapshot {
    if (isP2pReconnectSuppressed(this.deps.getConfig())) {
      return this.settleWithoutReconnect(errorCode, errorMessage);
    }

    const { attempt, isOfflineMode, delayMs, nextRetryAt } = computeP2pRetryTiming(
      this.snapshot.retryAttempt,
      this.deps.now(),
      this.deps.random(),
    );

    this.clearRetryTimer();
    this.retryTimer = globalThis.setTimeout(() => {
      this.retryTimer = null;
      if (!canAutoReconnectP2p(this.deps.getConfig())) {
        return;
      }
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

  /** Ends the keepalive session and settles in idle (or auth_revoked) when no reconnect will follow. */
  private settleWithoutReconnect(errorCode: string | null, errorMessage: string | null): P2pConnectionSnapshot {
    this.endSession();
    return this.emitSnapshot({
      state: this.deps.getConfig().revoked ? "auth_revoked" : "idle",
      localBaseUrl: "",
      rttMs: null,
      errorCode,
      errorI18nKey: mapP2pErrorI18nKey(errorCode),
      errorMessage,
      nextRetryAt: null,
    });
  }

  private bindBrowserEvents(): void {
    this.removeBrowserListeners = bindP2pWindowListeners(
      () => {
        if (
          (this.snapshot.state === "reconnecting" || this.snapshot.state === "peer_offline") &&
          canAutoReconnectP2p(this.deps.getConfig())
        ) {
          void this.connectNow();
        }
      },
      () => {
        if (this.deps.keepTimersInBackground()) {
          return;
        }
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
        globalThis.clearTimeout(this.backgroundPauseTimer ?? undefined);
        this.backgroundPauseTimer = null;
        if (
          this.pausedByBackground ||
          this.snapshot.state === "reconnecting" ||
          this.snapshot.state === "peer_offline"
        ) {
          this.pausedByBackground = false;
          if (canAutoReconnectP2p(this.deps.getConfig())) {
            void this.connectNow();
          }
        }
      },
    );
  }

  private clearRetryTimer(): void {
    globalThis.clearTimeout(this.retryTimer ?? undefined);
    this.retryTimer = null;
  }

  private endSession(): void {
    this.sessionGeneration += 1;
    this.clearTimers();
    this.pausedByBackground = false;
    this.deps.stopKeepalive();
  }

  private clearTimers(): void {
    this.clearRetryTimer();
    globalThis.clearTimeout(this.backgroundPauseTimer ?? undefined);
    this.backgroundPauseTimer = null;
  }
}

export const p2pConnectionManager = new P2pConnectionManager();
