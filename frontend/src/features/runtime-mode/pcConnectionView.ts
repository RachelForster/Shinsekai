import type { MessageKey, TranslateFn } from "../../shared/i18n";
import type { P2pConnectionSnapshot, P2pConnectionState } from "../../shared/platform/p2pConnectionManager";

/** How the picture at the top is drawn: the line between the phone and the computer, and the mark on it. */
export type PcConnectionTone = "busy" | "danger" | "idle" | "ok" | "warn";

/** The one thing the main button does in this state. */
export type PcConnectionAction = "cancel" | "connect" | "disconnect" | "pair" | "reconnect";

export interface PcConnectionView {
  action: PcConnectionAction;
  statusKey: MessageKey;
  tone: PcConnectionTone;
}

const P2P_VIEWS: Record<P2pConnectionState, PcConnectionView> = {
  auth_revoked: { action: "pair", statusKey: "remoteP2p.mobile.state.auth_revoked", tone: "danger" },
  authenticating: { action: "cancel", statusKey: "remoteP2p.mobile.state.authenticating", tone: "busy" },
  connected: { action: "disconnect", statusKey: "remoteP2p.mobile.state.connected", tone: "ok" },
  connecting: { action: "cancel", statusKey: "remoteP2p.mobile.state.connecting", tone: "busy" },
  discovering: { action: "cancel", statusKey: "remoteP2p.mobile.state.discovering", tone: "busy" },
  idle: { action: "connect", statusKey: "remoteP2p.mobile.state.idle", tone: "idle" },
  peer_offline: { action: "reconnect", statusKey: "remoteP2p.mobile.state.peer_offline", tone: "warn" },
  reconnecting: { action: "reconnect", statusKey: "remoteP2p.mobile.state.reconnecting", tone: "warn" },
};

export function describeP2pConnection(state: P2pConnectionState): PcConnectionView {
  return P2P_VIEWS[state];
}

/** The word for the route in use, or nothing while it is still being worked out. */
export function connectionPathKey(pathType: P2pConnectionSnapshot["pathType"]): MessageKey | null {
  if (pathType === "direct" || pathType === "lan") return "remoteP2p.mobile.path.direct";
  return pathType === "relay" ? "remoteP2p.mobile.path.relay" : null;
}

/** Why asking a computer by its address failed. When nobody answers there are only the browser's own English words. */
export function lanErrorText(error: unknown, t: TranslateFn): string {
  if (error instanceof TypeError) return t("remoteP2p.error.peerOffline");
  return error instanceof Error ? error.message : String(error);
}

/** An endpoint id is far too long to read; its two ends are enough to tell computers apart. */
export function shortEndpointId(value: string): string {
  const cleaned = value.trim();
  return cleaned.length <= 16 ? cleaned : `${cleaned.slice(0, 8)}…${cleaned.slice(-6)}`;
}
