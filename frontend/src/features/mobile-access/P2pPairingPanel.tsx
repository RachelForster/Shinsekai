import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Laptop, QrCode, RefreshCw, ShieldOff, Trash2 } from "lucide-react";

import {
  createP2pPairingQr,
  getP2pHostStatus,
  isTauriP2pAvailable,
  parseP2pCommandError,
  revokeP2pDevice,
  syncP2pHostConfig,
  type P2pHostStatus,
  type P2pPairingQrInfo,
} from "../../shared/desktop/p2pApi";
import { configQueryKey } from "../../entities/config/repository";
import { useI18n } from "../../shared/i18n";
import { mapP2pErrorI18nKey } from "../../shared/platform/p2pConnectionTypes";
import { formatPlatformError, PlatformRequestError } from "../../shared/platform/errors";
import { getPlatform } from "../../shared/platform/platform";
import type {
  AppConfig,
  PairedDeviceDto,
  RemoteAccessConfigDto,
  RemoteAccessConfigPatch,
  SystemRemoteAccessConfig,
} from "../../shared/platform/types";
import { useOptionalQueryClient } from "../../shared/plugin/optionalQueryClient";
import { AsyncButton, Button, Switch, TextInput, useToast } from "../../shared/ui";
import "./P2pPairingPanel.css";

function shortId(value: string | null | undefined): string {
  const cleaned = (value ?? "").trim();
  if (cleaned.length <= 16) return cleaned || "-";
  return `${cleaned.slice(0, 8)}...${cleaned.slice(-6)}`;
}

function formatUnixTime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "-";
  return new Date(seconds * 1000).toLocaleString();
}

function toSystemRemoteAccessConfig(cfg: RemoteAccessConfigDto): SystemRemoteAccessConfig {
  return {
    enabled: Boolean(cfg.enabled),
    device_name: cfg.deviceName ?? "",
    bootstrap_url: cfg.bootstrapUrl ?? "",
    custom_relay_enabled: Boolean(cfg.customRelayEnabled),
    custom_relay_url: cfg.customRelayUrl ?? "",
    custom_relay_quic_port: Number.isFinite(cfg.customRelayQuicPort) ? cfg.customRelayQuicPort : 7842,
  };
}

export function P2pPairingPanel() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const queryClient = useOptionalQueryClient();
  const tauriAvailable = isTauriP2pAvailable();

  const [config, setConfig] = useState<RemoteAccessConfigDto | null>(null);
  const [hostStatus, setHostStatus] = useState<P2pHostStatus | null>(null);
  const [devices, setDevices] = useState<PairedDeviceDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generatingQr, setGeneratingQr] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [qrInfo, setQrInfo] = useState<P2pPairingQrInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [copiedUri, setCopiedUri] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hostSyncPending, setHostSyncPending] = useState(false);
  const hostSyncPendingRef = useRef(false);

  const updateHostSyncPending = useCallback((pending: boolean) => {
    hostSyncPendingRef.current = pending;
    setHostSyncPending(pending);
  }, []);

  const [deviceName, setDeviceName] = useState("");
  const [bootstrapUrl, setBootstrapUrl] = useState("");
  const [customRelayEnabled, setCustomRelayEnabled] = useState(false);
  const [customRelayUrl, setCustomRelayUrl] = useState("");
  const [customRelayQuicPort, setCustomRelayQuicPort] = useState("7842");

  const applyConfigForm = useCallback((next: RemoteAccessConfigDto) => {
    setConfig(next);
    setDeviceName(next.deviceName ?? "");
    setBootstrapUrl(next.bootstrapUrl ?? "");
    setCustomRelayEnabled(Boolean(next.customRelayEnabled));
    setCustomRelayUrl(next.customRelayUrl ?? "");
    setCustomRelayQuicPort(String(next.customRelayQuicPort ?? 7842));
  }, []);

  const fetchPanelData = useCallback(async () => {
    const remote = getPlatform().remote;
    const [cfg, devRes, nativeStatus] = await Promise.all([
      remote.getConfig(),
      remote.listDevices(),
      tauriAvailable ? getP2pHostStatus().catch(() => null) : Promise.resolve(null),
    ]);
    applyConfigForm(cfg);
    setDevices(devRes.devices);
    setHostStatus(nativeStatus);
  }, [applyConfigForm, tauriAvailable]);

  const formatPanelError = useCallback(
    (err: unknown) => {
      if (err instanceof PlatformRequestError) {
        return formatPlatformError(err, t);
      }
      const parsed = parseP2pCommandError(err);
      if (parsed.errorCode) {
        const p2pKey = mapP2pErrorI18nKey(parsed.errorCode);
        if (p2pKey) {
          return t(p2pKey);
        }
        return formatPlatformError(
          new PlatformRequestError(parsed.message, 0, parsed.errorCode, parsed.errorParams),
          t,
        );
      }
      return parsed.message || formatPlatformError(err, t);
    },
    [t],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (hostSyncPendingRef.current && tauriAvailable) {
        await syncP2pHostConfig();
        updateHostSyncPending(false);
      }
      await fetchPanelData();
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setLoading(false);
    }
  }, [fetchPanelData, formatPanelError, tauriAvailable, updateHostSyncPending]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!qrInfo) {
      setSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, qrInfo.expiresAt - Math.floor(Date.now() / 1000));
      setSecondsLeft(remaining);
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [qrInfo]);

  const syncAndSaveConfig = async (patch: RemoteAccessConfigPatch) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await getPlatform().remote.saveConfig(patch);
      applyConfigForm(updated);
      const nextRemoteAccess = toSystemRemoteAccessConfig(updated);
      queryClient?.setQueryData<AppConfig>(configQueryKey, (current) =>
        current
          ? { ...current, system_config: { ...current.system_config, remote_access: nextRemoteAccess } }
          : current,
      );
      void queryClient?.invalidateQueries({ queryKey: configQueryKey });
      if (!updated.enabled) {
        setQrInfo(null);
        setQrDataUrl("");
      }
      if (tauriAvailable) {
        const nextStatus = await syncP2pHostConfig();
        setHostStatus(nextStatus);
        updateHostSyncPending(false);
      }
      showToast({ kind: "success", title: t("remoteP2p.desktop.savedSuccess") });
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateQr = async () => {
    if (!tauriAvailable) {
      setError(t("remoteP2p.desktop.unavailable"));
      return;
    }
    setGeneratingQr(true);
    setError(null);
    try {
      const info = await createP2pPairingQr(300);
      const rendered = await getPlatform().remote.renderPairingQr(info.uri);
      setQrInfo(info);
      setQrDataUrl(rendered.qrCodeDataUrl);
      setCopiedUri(false);
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setGeneratingQr(false);
    }
  };

  const handleCopyUri = async () => {
    if (!qrInfo?.uri) return;
    await navigator.clipboard.writeText(qrInfo.uri);
    setCopiedUri(true);
    showToast({ kind: "success", title: t("remoteP2p.desktop.copied") });
  };

  const handleRevoke = async (endpointId: string) => {
    setBusyDeviceId(endpointId);
    setError(null);
    try {
      if (tauriAvailable) {
        await revokeP2pDevice(endpointId);
      } else {
        await getPlatform().remote.revokeDevice(endpointId);
      }
      await loadAll();
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleDelete = async (endpointId: string) => {
    setBusyDeviceId(endpointId);
    setError(null);
    try {
      await getPlatform().remote.deleteDevice(endpointId);
      if (tauriAvailable) {
        try {
          const nextStatus = await syncP2pHostConfig();
          setHostStatus(nextStatus);
          updateHostSyncPending(false);
        } catch (syncErr) {
          updateHostSyncPending(true);
          await fetchPanelData().catch(() => null);
          setError(formatPanelError(syncErr));
          return;
        }
      }
      await loadAll();
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRetryHostSync = async () => {
    if (!tauriAvailable) return;
    setSaving(true);
    setError(null);
    try {
      const nextStatus = await syncP2pHostConfig();
      setHostStatus(nextStatus);
      updateHostSyncPending(false);
      await fetchPanelData();
      showToast({ kind: "success", title: t("remoteP2p.desktop.savedSuccess") });
    } catch (err) {
      setError(formatPanelError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAdvanced = () => {
    const parsedPort = Number.parseInt(customRelayQuicPort.trim(), 10);
    const quicPort = Number.isFinite(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 7842;
    void syncAndSaveConfig({
      bootstrapUrl: bootstrapUrl.trim(),
      customRelayEnabled,
      customRelayQuicPort: quicPort,
      customRelayUrl: customRelayUrl.trim(),
      deviceName: deviceName.trim(),
    });
  };

  const enabled = Boolean(config?.enabled);
  const running = Boolean(hostStatus?.running);
  const effectiveRelay =
    hostStatus?.relayUrl || (customRelayEnabled && customRelayUrl) || config?.defaultRelayUrl || "";

  return (
    <div className="p2p-pairing-panel">
      <div className="p2p-pairing-panel__lead">
        <Laptop aria-hidden size={18} />
        <p>{t("remoteP2p.desktop.lead")}</p>
      </div>

      {!tauriAvailable ? <p className="p2p-pairing-panel__error">{t("remoteP2p.desktop.unavailable")}</p> : null}
      {error ? (
        <div className="p2p-pairing-panel__error" role="alert">
          <span>{error}</span>
          {hostSyncPending ? (
            <Button
              disabled={loading || saving}
              icon={<RefreshCw aria-hidden className="button__icon" />}
              onClick={() => void handleRetryHostSync()}
              type="button"
            >
              {t("common.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="p2p-pairing-panel__toggle-row">
        <div>
          <Switch
            checked={enabled}
            disabled={loading || saving || !config}
            onChange={(e) => void syncAndSaveConfig({ enabled: e.target.checked })}
          >
            {t("remoteP2p.desktop.enableLabel")}
          </Switch>
          <p className="p2p-pairing-panel__help">{t("remoteP2p.desktop.enableDesc")}</p>
        </div>
        <Button
          disabled={loading || saving}
          icon={<RefreshCw aria-hidden className="button__icon" />}
          onClick={() => void loadAll()}
          type="button"
        >
          {t("remoteP2p.desktop.refreshStatus")}
        </Button>
      </div>

      <div className="p2p-pairing-panel__meta-grid">
        <div className="p2p-pairing-panel__meta-item">
          <span className="p2p-pairing-panel__meta-label">{t("remoteP2p.desktop.statusLabel")}</span>
          <span className="p2p-pairing-panel__badge" data-tone={running ? "ok" : "idle"}>
            {running ? t("remoteP2p.desktop.statusRunning") : t("remoteP2p.desktop.statusStopped")}
          </span>
        </div>
        <div className="p2p-pairing-panel__meta-item">
          <span className="p2p-pairing-panel__meta-label">{t("remoteP2p.desktop.connectedPeersLabel")}</span>
          <span className="p2p-pairing-panel__meta-value">{hostStatus?.connectedPeers ?? 0}</span>
        </div>
        <div className="p2p-pairing-panel__meta-item">
          <span className="p2p-pairing-panel__meta-label">{t("remoteP2p.desktop.endpointIdLabel")}</span>
          <span className="p2p-pairing-panel__meta-value" title={hostStatus?.endpointId ?? ""}>
            {shortId(hostStatus?.endpointId)}
          </span>
        </div>
        <div className="p2p-pairing-panel__meta-item">
          <span className="p2p-pairing-panel__meta-label">{t("remoteP2p.desktop.relayUrlLabel")}</span>
          <span className="p2p-pairing-panel__meta-value">{effectiveRelay || "-"}</span>
        </div>
      </div>

      {running ? (
        <div className="p2p-pairing-panel__qr-card">
          <div className="p2p-pairing-panel__qr-actions">
            <AsyncButton
              disabled={generatingQr}
              icon={<QrCode aria-hidden className="button__icon" />}
              loading={generatingQr}
              onClick={() => void handleGenerateQr()}
              type="button"
              variant="primary"
            >
              {generatingQr
                ? t("remoteP2p.desktop.generatingQr")
                : qrInfo
                  ? t("remoteP2p.desktop.refreshQr")
                  : t("remoteP2p.desktop.generateQr")}
            </AsyncButton>
            {qrInfo ? (
              <Button
                icon={
                  copiedUri ? (
                    <Check aria-hidden className="button__icon" />
                  ) : (
                    <Copy aria-hidden className="button__icon" />
                  )
                }
                onClick={() => void handleCopyUri()}
                type="button"
              >
                {copiedUri ? t("remoteP2p.desktop.copied") : t("remoteP2p.desktop.copyUri")}
              </Button>
            ) : null}
          </div>

          {qrDataUrl ? (
            <img alt={t("remoteP2p.desktop.generateQr")} className="p2p-pairing-panel__qr-image" src={qrDataUrl} />
          ) : null}

          {qrInfo ? (
            <div className="p2p-pairing-panel__pair-code">
              <span className="p2p-pairing-panel__meta-label">{t("remoteP2p.desktop.pairCodeLabel")}</span>
              <strong>{qrInfo.pairCode}</strong>
              <span className="p2p-pairing-panel__countdown" data-expired={secondsLeft <= 0 ? "true" : "false"}>
                {secondsLeft > 0
                  ? t("remoteP2p.desktop.expiresIn", { seconds: secondsLeft })
                  : t("remoteP2p.desktop.qrExpired")}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="p2p-pairing-panel__devices">
        <h3 className="p2p-pairing-panel__devices-title">{t("remoteP2p.desktop.devicesTitle")}</h3>
        {devices.length === 0 ? (
          <p className="p2p-pairing-panel__help">{t("remoteP2p.desktop.devicesEmpty")}</p>
        ) : (
          devices.map((dev) => (
            <div className="p2p-pairing-panel__device-row" key={dev.endpointId}>
              <div className="p2p-pairing-panel__device-info">
                <div className="p2p-pairing-panel__device-head">
                  <strong>{dev.deviceName}</strong>
                  <span className="p2p-pairing-panel__badge" data-tone={dev.revoked ? "revoked" : "ok"}>
                    {dev.revoked ? t("remoteP2p.desktop.deviceRevokedBadge") : t("remoteP2p.desktop.deviceActiveBadge")}
                  </span>
                </div>
                <span className="p2p-pairing-panel__meta-label">
                  {shortId(dev.endpointId)} ·{" "}
                  {t("remoteP2p.desktop.lastSeen", { time: formatUnixTime(dev.lastSeenAt) })}
                </span>
              </div>
              <div className="p2p-pairing-panel__device-actions">
                {!dev.revoked ? (
                  <Button
                    disabled={busyDeviceId === dev.endpointId}
                    icon={<ShieldOff aria-hidden className="button__icon" />}
                    onClick={() => void handleRevoke(dev.endpointId)}
                    type="button"
                  >
                    {t("remoteP2p.desktop.revokeDevice")}
                  </Button>
                ) : null}
                <Button
                  disabled={busyDeviceId === dev.endpointId}
                  icon={<Trash2 aria-hidden className="button__icon" />}
                  onClick={() => void handleDelete(dev.endpointId)}
                  type="button"
                >
                  {t("remoteP2p.desktop.deleteDevice")}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      <details className="p2p-pairing-panel__advanced">
        <summary>{t("remoteP2p.desktop.advancedSummary")}</summary>
        <div className="p2p-pairing-panel__form">
          <label className="p2p-pairing-panel__field">
            <span>{t("remoteP2p.desktop.deviceNameLabel")}</span>
            <TextInput
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder={t("remoteP2p.desktop.deviceNamePlaceholder")}
              value={deviceName}
            />
          </label>
          <label className="p2p-pairing-panel__field">
            <span>{t("remoteP2p.desktop.bootstrapUrlLabel")}</span>
            <TextInput
              onChange={(e) => setBootstrapUrl(e.target.value)}
              placeholder={t("remoteP2p.desktop.bootstrapUrlPlaceholder")}
              value={bootstrapUrl}
            />
          </label>
          <Switch checked={customRelayEnabled} onChange={(e) => setCustomRelayEnabled(e.target.checked)}>
            {t("remoteP2p.desktop.customRelayEnabledLabel")}
          </Switch>
          {customRelayEnabled ? (
            <>
              <label className="p2p-pairing-panel__field">
                <span>{t("remoteP2p.desktop.customRelayUrlLabel")}</span>
                <TextInput
                  onChange={(e) => setCustomRelayUrl(e.target.value)}
                  placeholder="https://www.dreemurr.com.cn/shinsekai/service/"
                  value={customRelayUrl}
                />
              </label>
              <label className="p2p-pairing-panel__field">
                <span>{t("remoteP2p.desktop.customRelayQuicPortLabel")}</span>
                <TextInput
                  onChange={(e) => setCustomRelayQuicPort(e.target.value)}
                  placeholder="7842"
                  value={customRelayQuicPort}
                />
              </label>
            </>
          ) : null}
          <div>
            <AsyncButton
              disabled={saving || loading}
              loading={saving}
              onClick={handleSaveAdvanced}
              type="button"
              variant="primary"
            >
              {saving ? t("remoteP2p.desktop.savingSettings") : t("remoteP2p.desktop.saveSettings")}
            </AsyncButton>
          </div>
        </div>
      </details>
    </div>
  );
}
