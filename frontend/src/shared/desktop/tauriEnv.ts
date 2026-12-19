declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const TAURI_PROTOCOLS = new Set(["shinsekai:", "tauri:"]);
export const TAURI_HOSTNAMES = new Set(["tauri.localhost", "shinsekai.localhost"]);

export function isMobileUserAgent(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent ?? "");
}

export function isTauriWebview(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return (
    Boolean(window.__TAURI_INTERNALS__) ||
    TAURI_PROTOCOLS.has(window.location.protocol) ||
    TAURI_HOSTNAMES.has(window.location.hostname)
  );
}

export function isTauriDesktopEnvironment(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const explicitTarget = import.meta.env.VITE_SHINSEKAI_TARGET?.trim().toLowerCase();
  if (explicitTarget === "mobile" || explicitTarget === "toy") {
    return false;
  }
  if (isMobileUserAgent()) {
    return false;
  }
  return isTauriWebview();
}
