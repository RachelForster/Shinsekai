import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PluginPageOverlay } from "../../../features/chat-stage/components/PluginPageOverlay";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { ChatBehaviorState, PluginBehaviorEvent } from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";

const repository = vi.hoisted(() => ({
  getUi: vi.fn(),
}));

vi.mock("../../../entities/plugin/repository", () => ({
  getPluginUiDetail: (pluginId: string) => repository.getUi(pluginId),
}));

describe("PluginPageOverlay layer bridge and chrome modes", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState({}, "", "/");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800, writable: true });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200, writable: true });
    repository.getUi.mockReset().mockResolvedValue({
      pages: [
        {
          frontendUrl:
            "/api/plugins/demo.plugin/frontend/dashboard/?pluginId=demo.plugin&pageId=dashboard&shinsekai_bridge_token=secret",
          id: "dashboard",
          kind: "tools",
          order: 10,
          pluginId: "demo.plugin",
          pluginVersion: "1.0.0",
          title: "Dashboard",
        },
      ],
      plugin: { id: "demo.plugin" },
    });
  });

  it("syncs host theme/locale/layer metadata and handles plugin-layer bridge messages", async () => {
    vi.stubEnv("VITE_SHINSEKAI_API_BASE", "http://127.0.0.1:8787");
    const onClose = vi.fn();
    const onFloatingChange = vi.fn();
    const onInteractiveChange = vi.fn();

    render(
      <I18nProvider language="en">
        <PluginPageOverlay
          chrome="pill"
          floating={false}
          inlineStage
          interactive
          layerId="hud-layer-1"
          layerSlot="hud"
          onClose={onClose}
          onLayerFloatingChange={onFloatingChange}
          onLayerInteractiveChange={onInteractiveChange}
          syncHostTheme
          target={{ mode: "layer", pageId: "dashboard", pluginId: "demo.plugin", presentationId: "hud-1" }}
        />
      </I18nProvider>,
    );

    const frame = (await screen.findByTitle("Dashboard")) as HTMLIFrameElement;
    const dialog = screen.getByRole("dialog", { name: "Dashboard" });
    expect(dialog).toHaveClass("plugin-overlay--docked");
    expect(dialog).toHaveAttribute("data-stage-layer-chrome", "pill");
    expect(dialog).toHaveAttribute("data-chat-stage-hitbox", "true");
    expect(document.querySelector(".plugin-overlay__pill-bar")).toBeInTheDocument();
    expect(document.querySelector(".plugin-overlay__stage-bar")).not.toBeInTheDocument();

    const postMessage = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.load(frame);

    const expectedOrigin = "http://127.0.0.1:8787";
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ __shinsekai: "plugin-host", type: "theme.change" }),
      expectedOrigin,
    );
    expect(postMessage).toHaveBeenCalledWith(
      { __shinsekai: "plugin-host", language: "en", type: "locale.change" },
      expectedOrigin,
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        __shinsekai: "plugin-host",
        context: expect.objectContaining({ page: "chat-stage", slot: "hud", surface: "page" }),
        type: "context.change",
      }),
      expectedOrigin,
    );
    expect(postMessage).toHaveBeenCalledWith(
      {
        __shinsekai: "plugin-page",
        layer: { floating: false, interactive: true, layerId: "hud-layer-1", slot: "hud" },
        type: "layer.change",
      },
      expectedOrigin,
    );

    act(() => {
      for (const data of [
        { __shinsekai: "plugin-layer", type: "setInteractive", interactive: false },
        { __shinsekai: "plugin-layer", type: "setFloating", floating: true },
        { __shinsekai: "plugin-layer", type: "close" },
      ]) {
        window.dispatchEvent(
          new MessageEvent("message", { data, origin: expectedOrigin, source: frame.contentWindow }),
        );
      }
    });

    expect(onInteractiveChange).toHaveBeenCalledWith(false);
    expect(onFloatingChange).toHaveBeenCalledWith(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports chrome='none' and controlled floating transitions", async () => {
    const onFloatingChange = vi.fn();
    const target: PluginPageTarget = {
      mode: "layer",
      pageId: "dashboard",
      pluginId: "demo.plugin",
      presentationId: "hud-2",
    };

    const { rerender } = render(
      <I18nProvider language="en">
        <PluginPageOverlay
          chrome="none"
          floating={false}
          inlineStage
          layerSlot="hud"
          onClose={vi.fn()}
          onLayerFloatingChange={onFloatingChange}
          renderInlineFloating
          target={target}
        />
      </I18nProvider>,
    );

    await screen.findByTitle("Dashboard");
    const dialog = screen.getByRole("dialog", { name: "Dashboard" });
    expect(dialog).toHaveClass("plugin-overlay--docked");
    expect(dialog).toHaveAttribute("data-stage-layer-chrome", "none");
    expect(document.querySelector(".plugin-overlay__stage-bar")).not.toBeInTheDocument();
    expect(document.querySelector(".plugin-overlay__pill-bar")).not.toBeInTheDocument();

    rerender(
      <I18nProvider language="en">
        <PluginPageOverlay
          chrome="pill"
          floating={false}
          inlineStage
          layerSlot="hud"
          onClose={vi.fn()}
          onLayerFloatingChange={onFloatingChange}
          renderInlineFloating
          target={target}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Float window" }));
    expect(onFloatingChange).toHaveBeenCalledWith(true);
    expect(dialog).toHaveClass("plugin-overlay--docked");

    rerender(
      <I18nProvider language="en">
        <PluginPageOverlay
          chrome="pill"
          floating
          inlineStage
          layerSlot="hud"
          onClose={vi.fn()}
          onLayerFloatingChange={onFloatingChange}
          renderInlineFloating
          target={target}
        />
      </I18nProvider>,
    );
    expect(dialog).toHaveClass("plugin-overlay--inline-floating");
    expect(dialog).not.toHaveClass("plugin-overlay--docked");
  });

  it("does not duplicate initial behavior.state when iframe load fires before passive effects flush", async () => {
    vi.stubEnv("VITE_SHINSEKAI_API_BASE", "http://127.0.0.1:8787");
    let resolveUi!: (value: unknown) => void;
    repository.getUi.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUi = resolve;
        }),
    );

    const listeners = new Set<(event: PluginBehaviorEvent) => void>();
    const emit = (event: PluginBehaviorEvent) => {
      for (const listener of listeners) listener(event);
    };
    const subscribe = (listener: (event: PluginBehaviorEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };

    const matchingBehavior: ChatBehaviorState = {
      behaviorId: "werewolf",
      hud: { phase: "night", round: 1 },
      pluginId: "demo.plugin",
      stagePolicy: {
        allowFreeTextInterject: true,
        allowUnboundSpeakers: true,
        hideInputLayer: false,
        playbackEndAction: "idle",
      },
      stateVersion: 1,
    };
    const target: PluginPageTarget = {
      mode: "overlay",
      pageId: "dashboard",
      pluginId: "demo.plugin",
    };

    const { rerender } = render(
      <I18nProvider language="en">
        <PluginPageOverlay
          behavior={matchingBehavior}
          onClose={vi.fn()}
          subscribeBehaviorEvents={subscribe}
          target={target}
        />
      </I18nProvider>,
    );

    emit({ eventType: "phase.changed", payload: { phase: "night" }, pluginId: "demo.plugin", seq: 4 });

    let postMessageSpy!: ReturnType<typeof vi.spyOn>;
    let resolveLoadHandled!: () => void;
    const loadHandled = new Promise<void>((resolve) => {
      resolveLoadHandled = resolve;
    });
    let fakeNow = performance.now();
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => {
      fakeNow += 10;
      return fakeNow;
    });
    const observer = new MutationObserver(() => {
      const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="Dashboard"]');
      if (!iframe) {
        return;
      }
      observer.disconnect();
      nowSpy.mockRestore();
      postMessageSpy = vi.spyOn(iframe.contentWindow!, "postMessage");
      iframe.dispatchEvent(new Event("load"));
      resolveLoadHandled();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const actEnvHost = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevActEnv = actEnvHost.IS_REACT_ACT_ENVIRONMENT;
    actEnvHost.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      resolveUi({
        pages: [
          {
            frontendUrl:
              "/api/plugins/demo.plugin/frontend/dashboard/?pluginId=demo.plugin&pageId=dashboard&shinsekai_bridge_token=secret",
            id: "dashboard",
            kind: "tools",
            order: 10,
            pluginId: "demo.plugin",
            pluginVersion: "1.0.0",
            title: "Dashboard",
          },
        ],
        plugin: { id: "demo.plugin" },
      });
      await loadHandled;
    } finally {
      observer.disconnect();
      nowSpy.mockRestore();
      actEnvHost.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(postMessageSpy).toHaveBeenNthCalledWith(
      1,
      {
        __shinsekai: "plugin-page",
        behavior: matchingBehavior,
        type: "behavior.state",
      },
      "http://127.0.0.1:8787",
    );
    expect(postMessageSpy).toHaveBeenNthCalledWith(
      2,
      {
        __shinsekai: "plugin-page",
        eventType: "phase.changed",
        payload: { phase: "night" },
        pluginId: "demo.plugin",
        seq: 4,
        type: "behavior.event",
      },
      "http://127.0.0.1:8787",
    );
    expect(postMessageSpy).toHaveBeenCalledTimes(2);

    const updatedBehavior: ChatBehaviorState = {
      ...matchingBehavior,
      stateVersion: 2,
    };
    rerender(
      <I18nProvider language="en">
        <PluginPageOverlay
          behavior={updatedBehavior}
          onClose={vi.fn()}
          subscribeBehaviorEvents={subscribe}
          target={target}
        />
      </I18nProvider>,
    );

    expect(postMessageSpy).toHaveBeenNthCalledWith(
      3,
      {
        __shinsekai: "plugin-page",
        behavior: updatedBehavior,
        type: "behavior.state",
      },
      "http://127.0.0.1:8787",
    );
    expect(postMessageSpy).toHaveBeenCalledTimes(3);
  });
});
