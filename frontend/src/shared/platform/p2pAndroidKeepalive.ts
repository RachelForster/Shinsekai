import { isAndroidP2pKeepaliveActive, setAndroidP2pKeepalive } from "../desktop/androidNativeBridge";
import type { P2pPathType } from "../desktop/p2pApi";

/**
 * Starts (or refreshes) the Android foreground keepalive notification for an active P2P session.
 * Only raw values cross the bridge: the native service builds the notification text from Android
 * string resources so it follows the system locale.
 */
export function startAndroidP2pKeepalive(pathType: P2pPathType | null | undefined, peerName: string): void {
  setAndroidP2pKeepalive(true, peerName.trim(), pathType ?? "unknown");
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
