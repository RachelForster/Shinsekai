/** JS interface injected by `MainActivity.ShinsekaiAndroidBridge` into the Android WebView. */
export interface ShinsekaiAndroidNativeBridge {
  isAvailable(): boolean;
  /** Newer APKs only: opens an http(s) link in the system browser; false when nothing could open it. */
  openExternalUrl?(url: string): boolean;
  setP2pKeepalive(active: boolean, peerName: string, pathType: string): void;
  isP2pKeepaliveRunning(): boolean;
  updateFloatingState(characterName: string, spriteUrl: string, speechText: string): void;
  showFloatingNow(): boolean;
}

declare global {
  interface Window {
    ShinsekaiAndroid?: ShinsekaiAndroidNativeBridge;
  }
}

function getBridge(): ShinsekaiAndroidNativeBridge | null {
  if (typeof window === "undefined") {
    return null;
  }
  const bridge = window.ShinsekaiAndroid;
  if (!bridge) {
    return null;
  }
  try {
    return bridge.isAvailable() ? bridge : null;
  } catch {
    return null;
  }
}

function callBridge<T>(fallback: T, call: (bridge: ShinsekaiAndroidNativeBridge) => T): T {
  const bridge = getBridge();
  if (!bridge) return fallback;
  try {
    return call(bridge);
  } catch {
    // Native calls are best-effort; a failing bridge must never break the WebView UI.
    return fallback;
  }
}

export function isAndroidNativeBridgeAvailable(): boolean {
  return getBridge() !== null;
}

/**
 * Opens a link from the Android app in the system browser.
 * "unsupported" means an older APK without the native method: the caller must not
 * fall back to `window.open`, which would load the site in place of the app.
 */
export function openAndroidExternalUrl(url: string): "opened" | "failed" | "unsupported" {
  return callBridge<"opened" | "failed" | "unsupported">("unsupported", (bridge) => {
    if (typeof bridge.openExternalUrl !== "function") return "unsupported";
    return bridge.openExternalUrl(url) ? "opened" : "failed";
  });
}

export function setAndroidP2pKeepalive(active: boolean, peerName = "", pathType = ""): void {
  callBridge(undefined, (bridge) => bridge.setP2pKeepalive(active, peerName, pathType));
}

export function isAndroidP2pKeepaliveActive(): boolean {
  return callBridge(false, (bridge) => Boolean(bridge.isP2pKeepaliveRunning()));
}

export function updateAndroidFloatingState(characterName: string, spriteUrl: string, speechText: string): void {
  callBridge(undefined, (bridge) => bridge.updateFloatingState(characterName, spriteUrl, speechText));
}

/** Shows the system floating overlay (asking for overlay permission first when needed). */
export function showAndroidFloatingNow(): boolean {
  return callBridge(false, (bridge) => Boolean(bridge.showFloatingNow()));
}
