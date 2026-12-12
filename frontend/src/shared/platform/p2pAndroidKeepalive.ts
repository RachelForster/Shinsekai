import { isAndroidP2pKeepaliveActive, setAndroidP2pKeepalive } from "../desktop/androidNativeBridge";
import type { P2pPathType } from "../desktop/p2pApi";
import type { MessageKey } from "../i18n";
import { translateRuntimeMessage } from "../i18n/runtimeLanguage";

function pathLabelKey(pathType: P2pPathType | null | undefined): MessageKey {
  if (pathType === "direct") return "remoteP2p.mobile.path.direct";
  if (pathType === "relay") return "remoteP2p.mobile.path.relay";
  return "remoteP2p.mobile.path.unknown";
}

/** Starts (or refreshes) the Android foreground keepalive notification for an active P2P session. */
export function startAndroidP2pKeepalive(pathType: P2pPathType | null | undefined, peerName: string): void {
  const path = translateRuntimeMessage(pathLabelKey(pathType));
  setAndroidP2pKeepalive(
    true,
    `Shinsekai · ${peerName.trim() || "PC"}`,
    translateRuntimeMessage("remoteP2p.mobile.keepaliveText", { path }),
  );
}

export function stopAndroidP2pKeepalive(): void {
  setAndroidP2pKeepalive(false);
}

/**
 * Background reconnect timers may keep running only while the Android foreground
 * keepalive service is actually up; otherwise the OS would throttle them anyway.
 */
export function shouldKeepP2pTimersInBackground(): boolean {
  return isAndroidP2pKeepaliveActive();
}
