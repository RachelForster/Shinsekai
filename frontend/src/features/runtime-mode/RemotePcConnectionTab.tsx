import { QrCode } from "lucide-react";
import { useState } from "react";

import { useOptionalI18n } from "../../shared/i18n";
import { AlertDialog, Switch } from "../../shared/ui";
import { PcConnectionHero, type PcConnectionHeroAction } from "./PcConnectionHero";
import { PcConnectionMethods, type PcConnectionMethod } from "./PcConnectionMethods";
import { connectionPathKey, describeP2pConnection, shortEndpointId, type PcConnectionAction } from "./pcConnectionView";
import { usePcConnection, type PcConnection } from "./usePcConnection";
import "./RemotePcConnectionTab.css";

interface RemotePcConnectionTabProps {
  initialTransport?: "p2p" | "lan";
}

interface HeroProps {
  connection: PcConnection;
  onPair: () => void;
}

/** No computer yet: what connecting gives, the two steps on the computer, and the scan button. */
function UnpairedHero({ connection, onPair }: HeroProps) {
  const { t } = useOptionalI18n();
  const { busy, error, scanAvailable } = connection;
  return (
    <PcConnectionHero
      actions={
        scanAvailable
          ? [
              {
                disabled: busy !== null,
                icon: <QrCode aria-hidden />,
                kind: "primary",
                label: t(busy === "scan" ? "remoteP2p.mobile.scanning" : "remoteP2p.mobile.scanQrButton"),
                onClick: onPair,
              },
            ]
          : []
      }
      error={error}
      status={t("remoteP2p.mobile.emptyBody")}
      title={t("remoteP2p.mobile.emptyTitle")}
      tone={error ? "warn" : "idle"}
    >
      <ol className="pc-connect-hero__steps">
        <li>
          {t("remoteP2p.mobile.stepOpen", {
            page: t("system.title"),
            section: t("remoteP2p.section.navTitle"),
          })}
        </li>
        <li>{t("remoteP2p.mobile.stepScan", { button: t("remoteP2p.desktop.generateQr") })}</li>
      </ol>
    </PcConnectionHero>
  );
}

/** A paired computer, whatever its link is doing right now. */
function PairedHero({ connection, onPair }: HeroProps) {
  const { t } = useOptionalI18n();
  const { busy, config, connect, disconnect, error, retrySeconds, scanAvailable, snapshot } = connection;
  const view = describeP2pConnection(snapshot.state);
  const connected = snapshot.state === "connected";
  const pathKey = connected ? connectionPathKey(snapshot.pathType) : null;
  const endpointId = snapshot.pcEndpointId || config.pcEndpointId || "";

  const disconnectAction = (label: string, kind: PcConnectionHeroAction["kind"]): PcConnectionHeroAction => ({
    // A try that is under way can be called off; pairing and the rest have to finish first.
    disabled: busy !== null && busy !== "connect",
    kind,
    label,
    onClick: () => void disconnect(),
  });
  const mainActions: Record<PcConnectionAction, PcConnectionHeroAction[]> = {
    cancel: [disconnectAction(t("common.cancel"), "tonal")],
    connect: [
      {
        // The phone hangs up only after the try that was called off has ended; the next one waits for that by itself.
        disabled: busy !== null && busy !== "disconnect",
        kind: "primary",
        label: t("remoteP2p.mobile.connectButton"),
        onClick: () => void connect(),
      },
    ],
    disconnect: [disconnectAction(t("remoteP2p.mobile.disconnectButton"), "tonal")],
    pair: [
      {
        disabled: busy !== null,
        icon: <QrCode aria-hidden />,
        kind: "primary",
        label: t(scanAvailable ? "remoteP2p.mobile.rescanButton" : "remoteP2p.mobile.pasteUriLabel"),
        onClick: onPair,
      },
    ],
    reconnect: [
      {
        disabled: busy !== null,
        kind: "primary",
        label: t("remoteP2p.mobile.reconnectButton"),
        onClick: () => void connect(),
      },
      disconnectAction(t("remoteP2p.mobile.stopButton"), "plain"),
    ],
  };

  const status = [
    t(view.statusKey),
    pathKey ? t(pathKey) : null,
    connected && snapshot.rttMs != null ? t("remoteP2p.mobile.rttValue", { ms: snapshot.rttMs }) : null,
  ].filter(Boolean);
  const retryNote =
    view.action === "reconnect" && snapshot.retryAttempt > 0 && retrySeconds > 0
      ? t("remoteP2p.mobile.retryInfo", { attempt: snapshot.retryAttempt, seconds: retrySeconds })
      : null;

  return (
    <PcConnectionHero
      actions={mainActions[view.action]}
      // While the phone keeps trying, what went wrong is advice and not yet a failure.
      error={view.tone === "warn" ? null : error}
      notes={[
        snapshot.relayDataSaver ? t("remoteP2p.mobile.relayDataSaver") : null,
        view.tone === "warn" ? error : null,
        retryNote,
      ]}
      status={status.join(" · ")}
      title={
        snapshot.pcName || config.pcName || (endpointId ? shortEndpointId(endpointId) : t("ops.runtime.tabRemoteIdle"))
      }
      tone={view.tone}
    />
  );
}

/** A computer reached by its address on the same network. */
function LanHero({ connection, onPair }: HeroProps) {
  const { t } = useOptionalI18n();
  const { busy, config, error, lanError, lanReachability, recheckLan, scanAvailable, switchMode } = connection;
  const offline = lanReachability === "offline";
  const leave: PcConnectionHeroAction = {
    kind: offline ? "plain" : "tonal",
    label: t("remoteP2p.mobile.disconnectButton"),
    onClick: () => void switchMode("standalone", config.url, config.token),
  };
  const retry: PcConnectionHeroAction = {
    kind: "primary",
    label: t("remoteP2p.mobile.retryButton"),
    onClick: recheckLan,
  };
  // A paired computer has its own rows below; without one this is the only place to scan from.
  const scan: PcConnectionHeroAction = {
    disabled: busy !== null,
    icon: <QrCode aria-hidden />,
    kind: "plain",
    label: t(busy === "scan" ? "remoteP2p.mobile.scanning" : "remoteP2p.mobile.scanQrButton"),
    onClick: onPair,
  };
  return (
    <PcConnectionHero
      actions={[...(offline ? [retry] : []), leave, ...(scanAvailable && !config.pcEndpointId ? [scan] : [])]}
      error={error}
      notes={[config.url.replace(/^https?:\/\//, ""), offline ? lanError : null]}
      status={t(
        lanReachability === "ok"
          ? "remoteP2p.mobile.state.connected"
          : offline
            ? "remoteP2p.mobile.lanOffline"
            : "remoteP2p.mobile.state.connecting",
      )}
      title={t("remoteP2p.mobile.lanTitle")}
      tone={lanReachability === "ok" ? "ok" : offline ? "warn" : "busy"}
    />
  );
}

/** What to do with the paired computer besides connecting to it. */
function PairedPcRows({ connection, onPair }: HeroProps) {
  const { t } = useOptionalI18n();
  const { busy, config, connect, lanActive, setAutoConnect, snapshot, switchMode, unbind } = connection;
  const [confirming, setConfirming] = useState(false);
  const name = config.pcName || shortEndpointId(config.pcEndpointId ?? "");
  // Disconnected, the app still waits for this computer; leaving it for the phone's own models keeps the pairing.
  const canLeave =
    config.mode === "remote-pc" && !lanActive && (snapshot.state === "idle" || snapshot.state === "auth_revoked");
  return (
    <div className="pc-connect__card">
      {lanActive ? (
        <button className="pc-connect__row" disabled={busy !== null} onClick={() => void connect()} type="button">
          <span className="pc-connect__row-label">{t("remoteP2p.mobile.switchTo", { name })}</span>
        </button>
      ) : (
        <Switch
          checked={config.autoConnect !== false}
          className="pc-connect__row pc-connect__switch"
          onChange={(event) => setAutoConnect(event.target.checked)}
        >
          {t("remoteP2p.mobile.autoConnectLabel")}
        </Switch>
      )}
      {canLeave ? (
        <button
          className="pc-connect__row"
          disabled={busy !== null}
          onClick={() => void switchMode("standalone", config.url, config.token)}
          type="button"
        >
          <span className="pc-connect__row-label">{t("remoteP2p.mobile.phoneOnly")}</span>
        </button>
      ) : null}
      <button className="pc-connect__row" disabled={busy !== null} onClick={onPair} type="button">
        <span className="pc-connect__row-label">{t("remoteP2p.mobile.changePc")}</span>
      </button>
      <button
        className="pc-connect__row pc-connect__row--danger"
        disabled={busy !== null}
        onClick={() => setConfirming(true)}
        type="button"
      >
        <span className="pc-connect__row-label">{t("remoteP2p.mobile.unbindButton")}</span>
      </button>
      <AlertDialog
        body={t("remoteP2p.mobile.unbindBody", { name })}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("remoteP2p.mobile.unbindConfirm")}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void unbind();
        }}
        open={confirming}
        title={t("remoteP2p.mobile.unbindTitle")}
      />
    </div>
  );
}

/** Connects the phone to a computer: the state and one main button first, everything else below it. */
export function RemotePcConnectionTab({ initialTransport }: RemotePcConnectionTabProps) {
  const connection = usePcConnection();
  const { config, lanActive, scan, scanAvailable, snapshot } = connection;
  const paired = Boolean(config.pcEndpointId);
  const [method, setMethod] = useState<PcConnectionMethod | null>(() => {
    if (initialTransport === "lan") return "lan";
    return scanAvailable || paired || lanActive ? null : "paste";
  });
  const pair = () => {
    if (scanAvailable) void scan();
    else setMethod("paste");
  };

  return (
    <div className="pc-connect">
      {snapshot.state !== "idle" || (paired && !lanActive) ? (
        <PairedHero connection={connection} onPair={pair} />
      ) : lanActive ? (
        <LanHero connection={connection} onPair={pair} />
      ) : (
        <UnpairedHero connection={connection} onPair={pair} />
      )}
      {paired ? <PairedPcRows connection={connection} onPair={pair} /> : null}
      <PcConnectionMethods connection={connection} onOpenChange={setMethod} open={method} />
    </div>
  );
}
