import { useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, ShieldAlert, Wifi } from "lucide-react";

import { useOptionalI18n, type MessageKey } from "../../shared/i18n";
import { p2pConnectionManager, type P2pConnectionSnapshot } from "../../shared/platform/p2pConnectionManager";
import { getRuntimeTarget } from "../../shared/platform/runtimeTarget";
import { Button } from "../../shared/ui";
import { RuntimeModeDialog } from "./RuntimeModeDialog";
import "./P2pConnectionBanner.css";

function pathLabelKey(pathType: P2pConnectionSnapshot["pathType"]): MessageKey {
  if (pathType === "direct" || pathType === "lan") return "remoteP2p.mobile.path.direct";
  if (pathType === "relay") return "remoteP2p.mobile.path.relay";
  return "remoteP2p.mobile.path.unknown";
}

function bannerTone(state: P2pConnectionSnapshot["state"]): "ok" | "warn" | "danger" | "info" {
  if (state === "connected") return "ok";
  if (state === "auth_revoked") return "danger";
  if (state === "reconnecting" || state === "peer_offline") return "warn";
  return "info";
}

interface P2pConnectionBannerProps {
  variant?: "inline" | "stage";
}

export function P2pConnectionBanner({ variant = "inline" }: P2pConnectionBannerProps = {}) {
  const { t } = useOptionalI18n();
  const [snapshot, setSnapshot] = useState<P2pConnectionSnapshot>(() => p2pConnectionManager.getSnapshot());
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    setSnapshot(p2pConnectionManager.getSnapshot());
    return p2pConnectionManager.subscribe(setSnapshot);
  }, []);

  if (
    getRuntimeTarget() !== "mobile" ||
    snapshot.state === "idle" ||
    (variant === "stage" && snapshot.state === "connected")
  ) {
    return dialogOpen ? (
      <RuntimeModeDialog initialTransport="p2p" onClose={() => setDialogOpen(false)} open={dialogOpen} />
    ) : null;
  }

  const tone = bannerTone(snapshot.state);
  const pcLabel = snapshot.pcName || snapshot.pcEndpointId || "PC";
  const pathText = t(pathLabelKey(snapshot.pathType));

  let summaryText = t("remoteP2p.banner.connectingSummary");
  if (snapshot.state === "connected") {
    summaryText = t("remoteP2p.banner.connectedSummary", { name: pcLabel, path: pathText });
  } else if (snapshot.state === "reconnecting") {
    summaryText = t("remoteP2p.banner.reconnectingSummary", { attempt: Math.max(1, snapshot.retryAttempt) });
  } else if (snapshot.state === "peer_offline") {
    summaryText = t("remoteP2p.banner.peerOfflineSummary");
  } else if (snapshot.state === "auth_revoked") {
    summaryText = t("remoteP2p.banner.revokedSummary");
  }

  return (
    <>
      <div
        className={variant === "stage" ? "p2p-connection-banner p2p-connection-banner--stage" : "p2p-connection-banner"}
        data-tone={tone}
        data-variant={variant}
        role="status"
      >
        <div className="p2p-connection-banner__status">
          {tone === "danger" ? (
            <ShieldAlert aria-hidden size={16} />
          ) : tone === "warn" ? (
            <AlertTriangle aria-hidden size={16} />
          ) : (
            <Wifi aria-hidden size={16} />
          )}
          <span>{summaryText}</span>
          {snapshot.state === "connected" && snapshot.rttMs != null ? (
            <span className="p2p-connection-banner__meta">
              {t("remoteP2p.mobile.rttValue", { ms: snapshot.rttMs })}
            </span>
          ) : null}
          {snapshot.relayDataSaver ? (
            <span className="p2p-connection-banner__meta">{t("remoteP2p.mobile.relayDataSaver")}</span>
          ) : null}
        </div>
        <div className="p2p-connection-banner__actions">
          {snapshot.state === "reconnecting" || snapshot.state === "peer_offline" ? (
            <Button
              icon={<RefreshCw aria-hidden className="button__icon" />}
              onClick={() => void p2pConnectionManager.connectNow()}
              type="button"
            >
              {t("remoteP2p.banner.reconnectButton")}
            </Button>
          ) : null}
          <Button
            onClick={() => setDialogOpen(true)}
            type="button"
            variant={snapshot.state === "auth_revoked" ? "primary" : "default"}
          >
            {snapshot.state === "auth_revoked"
              ? t("remoteP2p.banner.rePairButton")
              : t("remoteP2p.banner.manageButton")}
          </Button>
        </div>
      </div>
      {dialogOpen ? (
        <RuntimeModeDialog initialTransport="p2p" onClose={() => setDialogOpen(false)} open={dialogOpen} />
      ) : null}
    </>
  );
}
