import { useEffect, useState } from "react";
import { ChevronRight, LoaderCircle, RefreshCw, ShieldAlert, Wifi, WifiOff } from "lucide-react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useOptionalI18n } from "../../shared/i18n";
import { p2pConnectionManager, type P2pConnectionSnapshot } from "../../shared/platform/p2pConnectionManager";
import { getRuntimeTarget } from "../../shared/platform/runtimeTarget";
import { connectionPathKey, describeP2pConnection, type PcConnectionTone } from "./pcConnectionView";
import { RuntimeModeDialog } from "./RuntimeModeDialog";
import "./P2pConnectionBanner.css";

const TONE_ICONS = {
  busy: LoaderCircle,
  danger: ShieldAlert,
  idle: Wifi,
  ok: Wifi,
  warn: WifiOff,
} as const satisfies Record<PcConnectionTone, typeof Wifi>;

type Translate = ReturnType<typeof useOptionalI18n>["t"];

function summarize(snapshot: P2pConnectionSnapshot, t: Translate): string {
  switch (snapshot.state) {
    case "connected":
      return t("remoteP2p.banner.connectedSummary", {
        name: snapshot.pcName || snapshot.pcEndpointId || "PC",
        path: t(connectionPathKey(snapshot.pathType) ?? "remoteP2p.mobile.state.connected"),
      });
    case "reconnecting":
      return t("remoteP2p.banner.reconnectingSummary", { attempt: Math.max(1, snapshot.retryAttempt) });
    case "peer_offline":
      return t("remoteP2p.banner.peerOfflineSummary");
    case "auth_revoked":
      return t("remoteP2p.banner.revokedSummary");
    default:
      return t("remoteP2p.banner.connectingSummary");
  }
}

interface P2pConnectionBannerProps {
  /** Opens the connection screen somewhere else; without it the banner shows its own. */
  onManage?: () => void;
  variant?: "inline" | "stage";
}

/** One line about the link to the computer; a tap on it opens the connection screen. */
export function P2pConnectionBanner({ onManage, variant = "inline" }: P2pConnectionBannerProps = {}) {
  const { t } = useOptionalI18n();
  const isPhone = useIsPhoneViewport();
  const [snapshot, setSnapshot] = useState<P2pConnectionSnapshot>(() => p2pConnectionManager.getSnapshot());
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    setSnapshot(p2pConnectionManager.getSnapshot());
    return p2pConnectionManager.subscribe(setSnapshot);
  }, []);

  const manage = onManage ?? (() => setDialogOpen(true));
  // A phone has no room to repeat that all is well; the Settings tab says so.
  const quietWhenConnected = variant === "stage" || isPhone;
  const hidden =
    getRuntimeTarget() !== "mobile" ||
    snapshot.state === "idle" ||
    (quietWhenConnected && snapshot.state === "connected");
  const { action, tone } = describeP2pConnection(snapshot.state);
  const Icon = TONE_ICONS[tone];

  return (
    <>
      {hidden ? null : (
        <div className="p2p-connection-banner" data-tone={tone} data-variant={variant} role="status">
          <button
            className="p2p-connection-banner__open"
            onClick={manage}
            title={t("remoteP2p.banner.manageButton")}
            type="button"
          >
            <Icon aria-hidden className="p2p-connection-banner__icon" />
            <span className="p2p-connection-banner__text">{summarize(snapshot, t)}</span>
            {snapshot.state === "connected" && snapshot.rttMs != null ? (
              <span className="p2p-connection-banner__meta">
                {t("remoteP2p.mobile.rttValue", { ms: snapshot.rttMs })}
              </span>
            ) : null}
            {action === "reconnect" || action === "pair" ? null : (
              <ChevronRight aria-hidden className="p2p-connection-banner__chevron" />
            )}
          </button>
          {action === "reconnect" ? (
            <button
              className="p2p-connection-banner__action"
              onClick={() => void p2pConnectionManager.connectNow()}
              type="button"
            >
              <RefreshCw aria-hidden />
              {t("remoteP2p.banner.reconnectButton")}
            </button>
          ) : action === "pair" ? (
            <button className="p2p-connection-banner__action" onClick={manage} type="button">
              {t("remoteP2p.banner.rePairButton")}
            </button>
          ) : null}
        </div>
      )}
      {dialogOpen ? (
        <RuntimeModeDialog initialTransport="p2p" onClose={() => setDialogOpen(false)} open={dialogOpen} />
      ) : null}
    </>
  );
}
