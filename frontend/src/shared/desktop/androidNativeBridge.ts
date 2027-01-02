/** JS interface injected by `MainActivity.ShinsekaiAndroidBridge` into the Android WebView. */
export interface ShinsekaiAndroidNativeBridge {
  isAvailable(): boolean;
  /** Newer APKs only: opens an http(s) link in the system browser; false when nothing could open it. */
  openExternalUrl?(url: string): boolean;
  setP2pKeepalive(active: boolean, peerName: string, pathType: string): void;
  isP2pKeepaliveRunning(): boolean;
  updateFloatingState(characterName: string, spriteUrl: string, speechText: string): void;
  showFloatingNow(): boolean;
  /** Newer APKs only: whether leaving the app shows the floating overlay by itself. */
  setFloatingAutoOnLeave?(enabled: boolean): boolean;
  isFloatingAutoOnLeave?(): boolean;
  /** Newer APKs only: the overlay only follows a chat that is on screen. */
  setChatStageActive?(active: boolean): void;
  /** Newer APKs only: the page has a sheet or dialog open that the back button closes, so nothing else reacts to it. */
  setPageClosesOnBack?(active: boolean): void;
  /** Newer APKs only: on-screen keyboard height in CSS px; changes arrive as {@link ANDROID_KEYBOARD_INSET_EVENT}. */
  getKeyboardInset?(): number;
  /** Newer APKs only: the page is dark, so the status and navigation bar icons over it must be light. */
  setSystemBarsDark?(dark: boolean): void;
}

/** Fired on `window` by the APK when the on-screen keyboard height changes; `detail` is the height in CSS px. */
export const ANDROID_KEYBOARD_INSET_EVENT = "shinsekai:keyboard-inset";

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

/** Whether this APK knows the auto floating setting (older builds lack the native methods). */
export function isAndroidFloatingAutoSupported(): boolean {
  return callBridge(false, (bridge) => typeof bridge.setFloatingAutoOnLeave === "function");
}

export function isAndroidFloatingAutoOnLeave(): boolean {
  return callBridge(false, (bridge) => Boolean(bridge.isFloatingAutoOnLeave?.()));
}

/** Turns the setting on or off; returns false when the overlay permission still has to be granted. */
export function setAndroidFloatingAutoOnLeave(enabled: boolean): boolean {
  return callBridge(false, (bridge) => Boolean(bridge.setFloatingAutoOnLeave?.(enabled)));
}

export function setAndroidChatStageActive(active: boolean): void {
  callBridge(undefined, (bridge) => bridge.setChatStageActive?.(active));
}

export function setAndroidPageClosesOnBack(active: boolean): void {
  callBridge(undefined, (bridge) => bridge.setPageClosesOnBack?.(active));
}

export function setAndroidSystemBarsDark(dark: boolean): void {
  callBridge(undefined, (bridge) => bridge.setSystemBarsDark?.(dark));
}

/** Whether this APK reports the keyboard height itself (the WebView does not when the keyboard overlays the page). */
export function isAndroidKeyboardInsetSupported(): boolean {
  return callBridge(false, (bridge) => typeof bridge.getKeyboardInset === "function");
}

export function getAndroidKeyboardInset(): number {
  return callBridge(0, (bridge) => Number(bridge.getKeyboardInset?.()) || 0);
}
