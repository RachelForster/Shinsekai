import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridgeState = vi.hoisted(() => ({
  remoteActive: true,
  pcEndpointId: "pc-a",
  liveBridge: "http://127.0.0.1:50002" as string | null,
}));

vi.mock("../../../shared/platform/platform", () => ({
  resolveEffectiveRemoteBridge: () =>
    bridgeState.liveBridge ? { apiBase: bridgeState.liveBridge, token: "tok" } : null,
}));

vi.mock("../../../shared/platform/runtimeTarget", () => ({
  getRemoteBridgeConfig: () => ({ transportType: "iroh", pcEndpointId: bridgeState.pcEndpointId, url: "" }),
  isRemotePcActive: () => bridgeState.remoteActive,
}));

import {
  cacheRemoteThemeManifest,
  currentThemeSource,
  forgetCachedRemoteTheme,
  isSameThemeSource,
  readCachedRemoteThemeManifest,
} from "../../../features/chat-stage/theme/remoteThemeCache";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

const manifest = (id: string) => ({ id, tokens: {} }) as unknown as ChatThemeManifest;

describe("remote chat theme cache", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.assign(bridgeState, { remoteActive: true, pcEndpointId: "pc-a", liveBridge: "http://127.0.0.1:50002" });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("caches only manifests confirmed by a live remote bridge", () => {
    bridgeState.liveBridge = null;
    const offline = currentThemeSource();
    expect(offline.kind).toBe("remote-offline");
    cacheRemoteThemeManifest(offline, manifest("default"));
    expect(readCachedRemoteThemeManifest(offline)).toBeNull();

    bridgeState.liveBridge = "http://127.0.0.1:50002";
    const live = currentThemeSource();
    cacheRemoteThemeManifest(live, manifest("starglass"));
    expect(readCachedRemoteThemeManifest(currentThemeSource())?.id).toBe("starglass");

    bridgeState.liveBridge = null;
    expect(readCachedRemoteThemeManifest(currentThemeSource())?.id).toBe("starglass");
  });

  it("never serves one PC's cached theme for another PC or for local mode", () => {
    cacheRemoteThemeManifest(currentThemeSource(), manifest("starglass"));

    bridgeState.pcEndpointId = "pc-b";
    expect(readCachedRemoteThemeManifest(currentThemeSource())).toBeNull();

    bridgeState.remoteActive = false;
    expect(currentThemeSource()).toEqual({ kind: "local" });
    expect(readCachedRemoteThemeManifest(currentThemeSource())).toBeNull();
  });

  it("detects a bridge switch or drop between request and response", () => {
    const before = currentThemeSource();
    expect(isSameThemeSource(before)).toBe(true);

    bridgeState.liveBridge = "http://127.0.0.1:50999";
    expect(isSameThemeSource(before)).toBe(false);

    bridgeState.liveBridge = null;
    expect(isSameThemeSource(before)).toBe(false);
  });

  it("forgets the cached manifest when that theme is deleted", () => {
    const live = currentThemeSource();
    cacheRemoteThemeManifest(live, manifest("starglass"));

    forgetCachedRemoteTheme("other");
    expect(readCachedRemoteThemeManifest(live)?.id).toBe("starglass");

    forgetCachedRemoteTheme("starglass");
    expect(readCachedRemoteThemeManifest(live)).toBeNull();
  });
});
