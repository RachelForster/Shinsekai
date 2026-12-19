import { isTauriDesktopEnvironment } from "./tauriEnv";

declare global {
  interface Window {
    __SHINSEKAI_RESTARTING__?: boolean;
    __SHINSEKAI_BRIDGE_RESTARTING__?: boolean;
    __SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__?: boolean;
  }
}

const bridgeRestartFinishedEvent = "shinsekai:bridge-restart-finished";
const bridgeRestartStateEvent = "shinsekai:bridge-restart-state";

export async function ensureDesktopBridgeRestartEvents() {
  if (!isTauriDesktopEnvironment() || typeof window === "undefined") {
    return;
  }
  if (window.__SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__) {
    return;
  }
  window.__SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__ = true;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<boolean>(bridgeRestartStateEvent, (event) => {
      if (event.payload) {
        markDesktopBridgeRestarting();
      } else {
        clearDesktopBridgeRestarting();
      }
    });
  } catch (error) {
    window.__SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__ = false;
    console.error("Desktop bridge restart listener failed", error);
  }
}

export function markDesktopRestarting() {
  if (typeof window !== "undefined") {
    window.__SHINSEKAI_RESTARTING__ = true;
  }
}

export function isDesktopRestarting() {
  return typeof window !== "undefined" && window.__SHINSEKAI_RESTARTING__ === true;
}

export function clearDesktopRestarting() {
  if (typeof window !== "undefined") {
    window.__SHINSEKAI_RESTARTING__ = false;
  }
}

export function markDesktopBridgeRestarting() {
  if (typeof window !== "undefined") {
    window.__SHINSEKAI_BRIDGE_RESTARTING__ = true;
  }
}

export function isDesktopBridgeRestarting() {
  return typeof window !== "undefined" && window.__SHINSEKAI_BRIDGE_RESTARTING__ === true;
}

export function clearDesktopBridgeRestarting() {
  if (typeof window !== "undefined") {
    window.__SHINSEKAI_BRIDGE_RESTARTING__ = false;
    window.dispatchEvent(new Event(bridgeRestartFinishedEvent));
  }
}

export function waitForDesktopBridgeRestart(timeoutMs = 15000) {
  if (!isDesktopBridgeRestarting() || typeof window === "undefined") {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener(bridgeRestartFinishedEvent, finish);
      resolve();
    };
    const timeoutId = window.setTimeout(finish, timeoutMs);
    window.addEventListener(bridgeRestartFinishedEvent, finish, { once: true });
  });
}

export function desktopRestartErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function isExpectedDesktopRestartDisconnect(error: unknown) {
  return isDesktopBridgeConnectionError(error) || isDesktopIpcDisconnect(error);
}

export function isDesktopBridgeConnectionError(error: unknown) {
  const message = desktopRestartErrorMessage(error).toLowerCase();
  return (
    message.includes("127.0.0.1") ||
    message.includes("localhost") ||
    message.includes("connection refused") ||
    message.includes("could not connect") ||
    message.includes("connection reset") ||
    message.includes("connection closed") ||
    message.includes("failed to fetch") ||
    message.includes("network")
  );
}

function isDesktopIpcDisconnect(error: unknown) {
  const message = desktopRestartErrorMessage(error).toLowerCase();
  return message.includes("ipc") || message.includes("channel");
}

export function waitForDesktopRestartExit(): Promise<never> {
  return new Promise(() => {});
}
