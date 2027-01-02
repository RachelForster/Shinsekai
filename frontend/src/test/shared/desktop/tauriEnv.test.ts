import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(),
  listen: vi.fn().mockResolvedValue(vi.fn()),
}));

import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { isTauriP2pAvailable } from "../../../shared/desktop/p2pApi";
import { isTauriDesktopEnvironment, isTauriWebview } from "../../../shared/desktop/tauriEnv";
import { getRuntimeTarget } from "../../../shared/platform/runtimeTarget";

describe("tauriEnv contract", () => {
  const originalLocation = window.location;
  const originalUserAgent = navigator.userAgent;

  const setLocation = (url: string) => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL(url),
    });
  };

  const setUserAgent = (ua: string) => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: ua,
    });
  };

  beforeEach(() => {
    delete window.__TAURI_INTERNALS__;
    delete window.__SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__;
    vi.unstubAllEnvs();
    setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
  });

  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
    delete window.__SHINSEKAI_BRIDGE_RESTART_EVENTS_BOUND__;
    vi.unstubAllEnvs();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    setUserAgent(originalUserAgent);
  });

  it("recognizes shinsekai.localhost and tauri.localhost across desktop, p2p, and target checks", () => {
    for (const origin of [
      "http://shinsekai.localhost/",
      "http://tauri.localhost/",
      "shinsekai://localhost/",
      "tauri://localhost/",
    ]) {
      setLocation(origin);
      expect(isTauriWebview()).toBe(true);
      expect(isTauriDesktopEnvironment()).toBe(true);
      expect(isTauriDesktop()).toBe(true);
      expect(isTauriP2pAvailable()).toBe(true);
      expect(getRuntimeTarget()).toBe("desktop");
    }
  });

  it("rejects plain web origins when Tauri internals are absent", () => {
    setLocation("http://127.0.0.1:8787/");
    expect(isTauriWebview()).toBe(false);
    expect(isTauriDesktopEnvironment()).toBe(false);
    expect(isTauriDesktop()).toBe(false);
    expect(isTauriP2pAvailable()).toBe(false);
    expect(getRuntimeTarget()).toBe("web");
  });

  it("distinguishes mobile Tauri webviews from desktop Tauri", () => {
    setLocation("http://shinsekai.localhost/");
    setUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 9)");
    expect(isTauriWebview()).toBe(true);
    expect(isTauriDesktopEnvironment()).toBe(false);
    expect(isTauriDesktop()).toBe(false);
    expect(isTauriP2pAvailable()).toBe(true);
    expect(getRuntimeTarget()).toBe("mobile");
  });
});
