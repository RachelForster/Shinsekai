import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Laptop, Link2, RefreshCw, Unlink, Wifi, WifiOff } from "lucide-react";

import { isTauriP2pAvailable } from "../../shared/desktop/p2pApi";
import { useOptionalI18n, type MessageKey } from "../../shared/i18n";
import { resetPlatformForModeSwitch } from "../../shared/platform/platform";
import { p2pConnectionManager, type P2pConnectionSnapshot } from "../../shared/platform/p2pConnectionManager";
import {
  getRemoteBridgeConfig,
  saveRemoteBridgeConfig,
  type MobileConnectionMode,
} from "../../shared/platform/runtimeTarget";
import { testRemotePcBridge } from "../../shared/platform/standalone";
import { Button, Switch, TextInput, useToast } from "../../shared/ui";
import { LanBridgePanel, RemoteRelayOverrideDetails } from "./LanBridgePanel";
import "./RuntimeModeDialog.css";

interface RemotePcConnectionTabProps {
  initialTransport?: "p2p" | "lan";
}

function shortId(value: string): string {
  const cleaned = value.trim();
  return cleaned.length <= 16 ? cleaned : `${cleaned.slice(0, 8)}...${cleaned.slice(-6)}`;
}

function stateLabelKey(state: P2pConnectionSnapshot["state"]): MessageKey {
  const map: Record<P2pConnectionSnapshot["state"], MessageKey> = {
    idle: "remoteP2p.mobile.state.idle",
    discovering: "remoteP2p.mobile.state.discovering",
    connecting: "remoteP2p.mobile.state.connecting",
    authenticating: "remoteP2p.mobile.state.authenticating",
    connected: "remoteP2p.mobile.state.connected",
    reconnecting: "remoteP2p.mobile.state.reconnecting",
    peer_offline: "remoteP2p.mobile.state.peer_offline",
    auth_revoked: "remoteP2p.mobile.state.auth_revoked",
  };
  return map[state];
}

function pathLabelKey(pathType: P2pConnectionSnapshot["pathType"]): MessageKey {
  if (pathType === "direct" || pathType === "lan") return "remoteP2p.mobile.path.direct";
  if (pathType === "relay") return "remoteP2p.mobile.path.relay";
  return "remoteP2p.mobile.path.unknown";
}

export function RemotePcConnectionTab({ initialTransport }: RemotePcConnectionTabProps) {
  const { t } = useOptionalI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const tauriAvailable = isTauriP2pAvailable();

  const initialBridge = getRemoteBridgeConfig();
  const [transportTab, setTransportTab] = useState<"p2p" | "lan">(
    initialTransport ?? (tauriAvailable || initialBridge.transportType === "iroh" ? "p2p" : "lan"),
  );
  const [snapshot, setSnapshot] = useState<P2pConnectionSnapshot>(() => p2pConnectionManager.getSnapshot());
  const [uriInput, setUriInput] = useState("");
  const [p2pBusy, setP2pBusy] = useState<"scan" | "pair" | "connect" | "disconnect" | "unbind" | null>(null);
  const [p2pErrorKey, setP2pErrorKey] = useState<MessageKey | null>(null);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [autoConnect, setAutoConnect] = useState(initialBridge.autoConnect !== false);
  const [pairedPcId, setPairedPcId] = useState(initialBridge.pcEndpointId ?? "");
  const [pairedPcName, setPairedPcName] = useState(initialBridge.pcName ?? "");
  const [pairedRelayUrl, setPairedRelayUrl] = useState(initialBridge.relayUrl ?? "");
  const [customRelayEnabled, setCustomRelayEnabled] = useState(Boolean(initialBridge.customRelayEnabled));
  const [customRelayUrl, setCustomRelayUrl] = useState(initialBridge.customRelayUrl ?? "");
  const [customRelayQuicPort, setCustomRelayQuicPort] = useState(String(initialBridge.customRelayQuicPort ?? 7842));
  const [bootstrapUrl, setBootstrapUrl] = useState(initialBridge.bootstrapUrl ?? "");

  const [connectionMode, setConnectionMode] = useState<MobileConnectionMode>(initialBridge.mode);
  const [remoteUrl, setRemoteUrl] = useState(initialBridge.url);
  const [remoteToken, setRemoteToken] = useState(initialBridge.token);
  const [testingRemote, setTestingRemote] = useState(false);
  const [remoteStatusMsg, setRemoteStatusMsg] = useState("");
  const [remoteStatusKind, setRemoteStatusKind] = useState<"ok" | "error" | null>(null);

  useEffect(() => {
    if (initialTransport) {
      setTransportTab(initialTransport);
    }
  }, [initialTransport]);

  useEffect(() => {
    setSnapshot(p2pConnectionManager.getSnapshot());
    return p2pConnectionManager.subscribe((next) => {
      setSnapshot(next);
      const latest = getRemoteBridgeConfig();
      setPairedPcId(latest.pcEndpointId ?? next.pcEndpointId);
      setPairedPcName(latest.pcName ?? next.pcName);
      setPairedRelayUrl(latest.relayUrl ?? next.relayUrl);
      setAutoConnect(latest.autoConnect !== false);
    });
  }, []);

  useEffect(() => {
    if (!snapshot.nextRetryAt) {
      setRetrySeconds(0);
      return;
    }
    const update = () => {
      setRetrySeconds(Math.max(0, Math.ceil(((snapshot.nextRetryAt ?? 0) - Date.now()) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [snapshot.nextRetryAt]);

  const handleScanQr = async () => {
    setP2pBusy("scan");
    setP2pErrorKey(null);
    try {
      const res = await p2pConnectionManager.scanAndPair();
      if (res.state === "connected") await queryClient.invalidateQueries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setP2pErrorKey(
        msg.includes("CAMERA_PERMISSION_DENIED")
          ? "remoteP2p.error.cameraPermissionDenied"
          : "remoteP2p.error.pairCodeInvalid",
      );
    } finally {
      setP2pBusy(null);
    }
  };

  const handlePairUri = async () => {
    const cleaned = uriInput.trim();
    if (!cleaned.toLowerCase().startsWith("shinsekai://pair")) {
      setP2pErrorKey("remoteP2p.error.invalidPairingUri");
      return;
    }
    setP2pBusy("pair");
    setP2pErrorKey(null);
    try {
      const res = await p2pConnectionManager.pairWithUri(cleaned);
      if (res.state === "connected") {
        setUriInput("");
        await queryClient.invalidateQueries();
      }
    } finally {
      setP2pBusy(null);
    }
  };

  const handleReconnect = async () => {
    setP2pBusy("connect");
    setP2pErrorKey(null);
    try {
      const res = await p2pConnectionManager.connectNow();
      if (res.state === "connected") await queryClient.invalidateQueries();
    } finally {
      setP2pBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setP2pBusy("disconnect");
    try {
      await p2pConnectionManager.disconnectManual();
      await queryClient.invalidateQueries();
    } finally {
      setP2pBusy(null);
    }
  };

  const handleUnbind = async () => {
    setP2pBusy("unbind");
    try {
      await p2pConnectionManager.unbind();
      setPairedPcId("");
      setPairedPcName("");
      setPairedRelayUrl("");
      await queryClient.invalidateQueries();
    } finally {
      setP2pBusy(null);
    }
  };

  const handleSaveCustomRelay = () => {
    const port = Number.parseInt(customRelayQuicPort.trim(), 10);
    saveRemoteBridgeConfig({
      bootstrapUrl: bootstrapUrl.trim(),
      customRelayEnabled,
      customRelayQuicPort: Number.isFinite(port) && port >= 0 && port <= 65535 ? port : 7842,
      customRelayUrl: customRelayUrl.trim(),
    });
    showToast({ kind: "success", title: t("remoteP2p.desktop.savedSuccess") });
  };

  const handleTestRemoteBridge = async () => {
    setTestingRemote(true);
    setRemoteStatusMsg("");
    setRemoteStatusKind(null);
    try {
      const result = await testRemotePcBridge({ bridgeUrl: remoteUrl, token: remoteToken });
      setRemoteStatusMsg(result.message);
      setRemoteStatusKind("ok");
      showToast({ kind: "success", title: t("ops.runtime.pcConnected"), message: result.message });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setRemoteStatusMsg(msg);
      setRemoteStatusKind("error");
      showToast({ kind: "error", title: t("ops.runtime.pcConnectFailed"), message: msg });
    } finally {
      setTestingRemote(false);
    }
  };

  const handleApplyConnectionMode = async (nextMode: MobileConnectionMode) => {
    const cleanUrl = remoteUrl.trim().replace(/\/+$/, "");
    if (nextMode === "remote-pc" && !cleanUrl) {
      showToast({
        kind: "error",
        title: t("ops.runtime.pcAddressRequiredTitle"),
        message: t("ops.runtime.pcAddressRequiredMsg"),
      });
      return;
    }
    setConnectionMode(nextMode);
    saveRemoteBridgeConfig({ mode: nextMode, transportType: "lan", url: cleanUrl, token: remoteToken.trim() });
    resetPlatformForModeSwitch();
    await queryClient.invalidateQueries();
    showToast({
      kind: "success",
      title: nextMode === "remote-pc" ? t("ops.runtime.switchedPcTitle") : t("ops.runtime.switchedStandaloneTitle"),
      message: nextMode === "remote-pc" ? t("ops.runtime.switchedPcMsg") : t("ops.runtime.switchedStandaloneMsg"),
    });
  };

  const activePcId = snapshot.pcEndpointId || pairedPcId;
  const activePcName = snapshot.pcName || pairedPcName;
  const activeRelay = snapshot.relayUrl || pairedRelayUrl;
  const displayError =
    (p2pErrorKey ? t(p2pErrorKey) : null) ?? (snapshot.errorI18nKey ? t(snapshot.errorI18nKey) : snapshot.errorMessage);
  const lanActive = connectionMode === "remote-pc" && getRemoteBridgeConfig().transportType !== "iroh";

  return (
    <div className="pc-connect">
      <div className="pc-connect__tabs" role="tablist">
        <button
          aria-selected={transportTab === "p2p"}
          className="pc-connect__tab"
          data-active={transportTab === "p2p" ? "true" : "false"}
          onClick={() => setTransportTab("p2p")}
          role="tab"
          type="button"
        >
          <Laptop aria-hidden size={15} />
          <span>{t("remoteP2p.tab.p2p")}</span>
        </button>
        <button
          aria-selected={transportTab === "lan"}
          className="pc-connect__tab"
          data-active={transportTab === "lan" ? "true" : "false"}
          onClick={() => setTransportTab("lan")}
          role="tab"
          type="button"
        >
          <Wifi aria-hidden size={15} />
          <span>{t("remoteP2p.tab.lan")}</span>
        </button>
      </div>

      {transportTab === "p2p" ? (
        <div className="pc-connect__stack">
          <div className="pc-connect__card">
            <div className="pc-connect__card-head">
              <div className="pc-connect__title-wrap">
                <span aria-hidden className="pc-connect__dot" data-state={snapshot.state} />
                <strong>
                  {activePcId ? activePcName || shortId(activePcId) : t("remoteP2p.mobile.statusCardTitle")}
                </strong>
              </div>
              <span className="pc-connect__badge" data-state={snapshot.state}>
                {t(stateLabelKey(snapshot.state))}
              </span>
            </div>

            {activePcId ? (
              <div className="pc-connect__meta">
                <code>{shortId(activePcId)}</code>
                {activeRelay ? <span className="pc-connect__relay">{activeRelay}</span> : null}
              </div>
            ) : null}

            {snapshot.state === "connected" ? (
              <p className="pc-connect__path">
                {t(pathLabelKey(snapshot.pathType))}
                {snapshot.rttMs != null ? ` · ${t("remoteP2p.mobile.rttValue", { ms: snapshot.rttMs })}` : ""}
              </p>
            ) : null}

            {snapshot.relayDataSaver ? (
              <p className="pc-connect__callout" data-tone="warn">
                {t("remoteP2p.mobile.relayDataSaver")}
              </p>
            ) : null}

            {(snapshot.state === "reconnecting" || snapshot.state === "peer_offline") && snapshot.retryAttempt > 0 ? (
              <p className="pc-connect__hint">
                {t("remoteP2p.mobile.retryInfo", { attempt: snapshot.retryAttempt, seconds: retrySeconds })}
              </p>
            ) : null}

            {displayError ? (
              <p className="pc-connect__callout" data-tone="danger" role="alert">
                {displayError}
              </p>
            ) : null}

            {activePcId ? (
              <>
                <hr className="pc-connect__divider" />
                <Switch
                  checked={autoConnect}
                  onChange={(e) => {
                    setAutoConnect(e.target.checked);
                    saveRemoteBridgeConfig({ autoConnect: e.target.checked });
                  }}
                >
                  {t("remoteP2p.mobile.autoConnectLabel")}
                </Switch>
                <div className="pc-connect__actions">
                  <Button
                    disabled={p2pBusy !== null}
                    icon={<RefreshCw aria-hidden className="button__icon" />}
                    onClick={() => void handleReconnect()}
                    type="button"
                  >
                    {t("remoteP2p.mobile.reconnectButton")}
                  </Button>
                  {snapshot.state !== "idle" ? (
                    <Button
                      disabled={p2pBusy !== null}
                      icon={<WifiOff aria-hidden className="button__icon" />}
                      onClick={() => void handleDisconnect()}
                      type="button"
                    >
                      {t("remoteP2p.mobile.disconnectButton")}
                    </Button>
                  ) : null}
                  <Button
                    disabled={p2pBusy !== null}
                    icon={<Unlink aria-hidden className="button__icon" />}
                    onClick={() => void handleUnbind()}
                    type="button"
                    variant="danger"
                  >
                    {t("remoteP2p.mobile.unbindButton")}
                  </Button>
                </div>
              </>
            ) : null}
          </div>

          <div className="pc-connect__card">
            <p className="pc-connect__hint">{t("remoteP2p.mobile.hint")}</p>
            {tauriAvailable ? (
              <Button
                className="pc-connect__scan-btn"
                disabled={p2pBusy !== null}
                icon={<Camera aria-hidden className="button__icon" />}
                onClick={() => void handleScanQr()}
                type="button"
                variant="primary"
              >
                {p2pBusy === "scan" ? t("remoteP2p.mobile.scanning") : t("remoteP2p.mobile.scanQrButton")}
              </Button>
            ) : null}

            <label className="pc-connect__field">
              <span>{t("remoteP2p.mobile.pasteUriLabel")}</span>
              <div className="pc-connect__uri-row">
                <TextInput
                  onChange={(e) => {
                    setUriInput(e.target.value);
                    if (p2pErrorKey === "remoteP2p.error.invalidPairingUri") {
                      setP2pErrorKey(null);
                    }
                  }}
                  placeholder={t("remoteP2p.mobile.pasteUriPlaceholder")}
                  value={uriInput}
                />
                <Button
                  disabled={p2pBusy !== null || !uriInput.trim()}
                  icon={<Link2 aria-hidden className="button__icon" />}
                  onClick={() => void handlePairUri()}
                  type="button"
                  variant={tauriAvailable ? "default" : "primary"}
                >
                  {p2pBusy === "pair" ? t("remoteP2p.mobile.pairing") : t("remoteP2p.mobile.pairButton")}
                </Button>
              </div>
            </label>
          </div>

          <RemoteRelayOverrideDetails
            bootstrapUrl={bootstrapUrl}
            customRelayEnabled={customRelayEnabled}
            customRelayQuicPort={customRelayQuicPort}
            customRelayUrl={customRelayUrl}
            onChangeBootstrapUrl={setBootstrapUrl}
            onChangeCustomRelayEnabled={setCustomRelayEnabled}
            onChangeCustomRelayQuicPort={setCustomRelayQuicPort}
            onChangeCustomRelayUrl={setCustomRelayUrl}
            onSave={handleSaveCustomRelay}
          />
        </div>
      ) : (
        <LanBridgePanel
          connectionMode={connectionMode}
          lanActive={lanActive}
          onApplyConnectionMode={handleApplyConnectionMode}
          onChangeToken={setRemoteToken}
          onChangeUrl={setRemoteUrl}
          onTestRemoteBridge={handleTestRemoteBridge}
          remoteStatusKind={remoteStatusKind}
          remoteStatusMsg={remoteStatusMsg}
          remoteToken={remoteToken}
          remoteUrl={remoteUrl}
          testingRemote={testingRemote}
        />
      )}
    </div>
  );
}
