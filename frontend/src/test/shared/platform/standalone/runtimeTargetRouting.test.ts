import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearActiveRemoteEndpoint,
  getRemoteBridgeConfig,
  isDesktopOnlyFeaturesHidden,
  isRemotePcActive,
  isStandaloneRuntimeActive,
  saveRemoteBridgeConfig,
  setActiveRemoteEndpoint,
} from "../../../../shared/platform/runtimeTarget";

const originalLocation = window.location;

describe("Standalone RuntimeTarget & Dual-Mode Platform Routing", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    delete (window as Window & { toy?: unknown }).toy;
  });

  afterEach(() => {
    clearActiveRemoteEndpoint();
    vi.unstubAllEnvs();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    window.history.replaceState({}, "", "/");
    delete (window as Window & { toy?: unknown }).toy;
  });

  it("never resolves /api/* against bilibili.com origin in Bilibili Toy mode", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "toy");
    vi.stubEnv("VITE_SHINSEKAI_STANDALONE", "true");
    vi.stubEnv("DEV", false);
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://www.bilibili.com/toy/shinsekai/#/chat"),
    });

    const { getPlatform, resolvePlatformHttpUrl } = await import("../../../../shared/platform/platform");
    expect(resolvePlatformHttpUrl("/api/config")).toBe("/api/config");

    const plat = getPlatform();
    const config = await plat.config.get();
    expect(config.characters.length).toBeGreaterThan(0);
    expect(config.adapter_catalog?.tts.some((opt) => opt.value === "siliconflow-tts")).toBe(true);
    expect(config.adapter_catalog?.tts.some((opt) => opt.value === "openai-tts")).toBe(true);
  });

  it("switches mobile runtime between StandalonePlatform and remote-pc HttpPlatform dynamically", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    vi.stubEnv("VITE_SHINSEKAI_STANDALONE", "true");

    const mod = await import("../../../../shared/platform/platform");
    const standalonePlat = mod.getPlatform();
    const standaloneConfig = await standalonePlat.config.get();
    expect(standaloneConfig.characters.some((c) => c.name === "Hoshina")).toBe(true);

    let modeChangeCalls = 0;
    const unsub = mod.onPlatformModeChange(() => {
      modeChangeCalls += 1;
    });

    saveRemoteBridgeConfig({
      mode: "remote-pc",
      url: "http://192.168.1.88:8787",
      token: "pc-secret",
    });
    expect(mod.resolvePlatformHttpUrl("/api/media/test.png")).toBe("http://192.168.1.88:8787/api/media/test.png");

    mod.resetPlatformForModeSwitch();
    expect(modeChangeCalls).toBe(1);

    const switchedPlat = mod.getPlatform();
    expect(switchedPlat).not.toBe(standalonePlat);
    unsub();
  });

  it("hides desktop-only UI on pure mobile even with embedded Python bridge while keeping transport routing", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F127.0.0.1%3A41261#/");

    expect(isStandaloneRuntimeActive()).toBe(false);
    expect(isDesktopOnlyFeaturesHidden()).toBe(true);

    const mod = await import("../../../../shared/platform/platform");
    expect(mod.resolvePlatformHttpUrl("/api/config")).toBe("http://127.0.0.1:41261/api/config");

    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2Flocalhost%3A41261#/");
    expect(isDesktopOnlyFeaturesHidden()).toBe(true);

    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F%5B%3A%3A1%5D%3A41261#/");
    expect(isDesktopOnlyFeaturesHidden()).toBe(true);

    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F192.168.1.88%3A8787#/");
    expect(isDesktopOnlyFeaturesHidden()).toBe(false);

    window.history.replaceState({}, "", "/");
    saveRemoteBridgeConfig({
      mode: "remote-pc",
      url: "http://192.168.1.88:8787",
      token: "pc-secret",
    });
    expect(isDesktopOnlyFeaturesHidden()).toBe(false);

    vi.stubEnv("VITE_SHINSEKAI_TARGET", "desktop");
    expect(isDesktopOnlyFeaturesHidden()).toBe(false);

    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");
    window.localStorage.clear();
    expect(isDesktopOnlyFeaturesHidden()).toBe(false);

    vi.stubEnv("VITE_SHINSEKAI_TARGET", "toy");
    expect(isDesktopOnlyFeaturesHidden()).toBe(true);
  });

  it("lets saved mobile Remote PC config override the embedded loopback bridge query param", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    vi.stubEnv("VITE_SHINSEKAI_STANDALONE", "true");
    window.history.replaceState(
      {},
      "",
      "/?shinsekai_bridge=http%3A%2F%2F127.0.0.1%3A41261&shinsekai_bridge_token=local-secret#/",
    );

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    try {
      const mod = await import("../../../../shared/platform/platform");
      expect(isRemotePcActive()).toBe(false);
      expect(isDesktopOnlyFeaturesHidden()).toBe(true);
      expect(mod.resolvePlatformHttpUrl("/api/config")).toBe("http://127.0.0.1:41261/api/config");

      await mod.getPlatform().config.get();
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "http://127.0.0.1:41261/api/config",
        expect.objectContaining({
          headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "local-secret" }),
        }),
      );

      saveRemoteBridgeConfig({
        mode: "remote-pc",
        url: "http://192.168.1.88:8787",
        token: "pc-secret",
      });
      mod.resetPlatformForModeSwitch();

      expect(isRemotePcActive()).toBe(true);
      expect(isDesktopOnlyFeaturesHidden()).toBe(false);
      expect(mod.resolvePlatformHttpUrl("/api/config")).toBe("http://192.168.1.88:8787/api/config");

      await mod.getPlatform().config.get();
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "http://192.168.1.88:8787/api/config",
        expect.objectContaining({
          headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "pc-secret" }),
        }),
      );

      saveRemoteBridgeConfig({ mode: "standalone" });
      mod.resetPlatformForModeSwitch();

      expect(isRemotePcActive()).toBe(false);
      expect(isDesktopOnlyFeaturesHidden()).toBe(true);
      expect(mod.resolvePlatformHttpUrl("/api/config")).toBe("http://127.0.0.1:41261/api/config");

      await mod.getPlatform().config.get();
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "http://127.0.0.1:41261/api/config",
        expect.objectContaining({
          headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "local-secret" }),
        }),
      );

      window.history.replaceState(
        {},
        "",
        "/?shinsekai_bridge=http%3A%2F%2F192.168.1.99%3A8787&shinsekai_bridge_token=lan-secret#/",
      );
      saveRemoteBridgeConfig({
        mode: "remote-pc",
        url: "http://192.168.1.88:8787",
        token: "pc-secret",
      });
      mod.resetPlatformForModeSwitch();
      expect(isRemotePcActive()).toBe(false);
      expect(mod.resolvePlatformHttpUrl("/api/config")).toBe("http://192.168.1.99:8787/api/config");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("persists customRelayQuicPort 0 across hydration and falls back on out-of-range values", () => {
    saveRemoteBridgeConfig({ customRelayQuicPort: 0 });
    expect(getRemoteBridgeConfig().customRelayQuicPort).toBe(0);

    window.localStorage.setItem("shinsekai-remote-bridge-v1", JSON.stringify({ customRelayQuicPort: -1 }));
    expect(getRemoteBridgeConfig().customRelayQuicPort).toBe(7842);

    window.localStorage.setItem("shinsekai-remote-bridge-v1", JSON.stringify({ customRelayQuicPort: 70000 }));
    expect(getRemoteBridgeConfig().customRelayQuicPort).toBe(7842);
  });

  it("resolveEffectiveRemoteBridge ignores leftover P2P endpoint when transportType is lan", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    setActiveRemoteEndpoint({ apiBase: "http://127.0.0.1:50099", token: "stale-p2p", pathType: "direct" });
    saveRemoteBridgeConfig({
      mode: "remote-pc",
      transportType: "lan",
      url: "http://192.168.1.42:8787",
      token: "lan-secret",
    });

    const { resolveEffectiveRemoteBridge } = await import("../../../../shared/platform/platform");
    expect(resolveEffectiveRemoteBridge()).toEqual({
      apiBase: "http://192.168.1.42:8787",
      token: "lan-secret",
    });
  });

  it("tells devices apart, and knows the same computer again after a lost link", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    const { getPlatformDevice, resetPlatformForModeSwitch } = await import("../../../../shared/platform/platform");
    const target = await import("../../../../shared/platform/runtimeTarget");
    const reach = (port: number, pcEndpointId?: string) => {
      const apiBase = `http://127.0.0.1:${port}`;
      target.setActiveRemoteEndpoint(port ? { apiBase, pathType: "direct", pcEndpointId, token: "tok" } : null);
      resetPlatformForModeSwitch();
      return getPlatformDevice();
    };
    expect(reach(0)).toBe("");
    target.saveRemoteBridgeConfig({ mode: "remote-pc", pcEndpointId: "pc-a", transportType: "iroh" });
    expect(reach(50001, "pc-a")).toBe("p2p:pc-a");
    expect(reach(0)).toBe("");
    expect(reach(50002)).toBe("p2p:pc-a");
    // A second computer is reached before its id is saved.
    expect(reach(50003, "pc-b")).toBe("p2p:pc-b");
    target.saveRemoteBridgeConfig({ transportType: "lan", url: "http://192.168.1.42:8787" });
    expect(reach(50003, "pc-b")).toBe("lan:http://192.168.1.42:8787");
  });
});
