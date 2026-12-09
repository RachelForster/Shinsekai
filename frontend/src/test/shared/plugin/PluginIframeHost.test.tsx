import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, type FrontendLanguage } from "../../../shared/i18n";
import { PluginIframeHost } from "../../../shared/plugin/PluginIframeHost";
import { applyThemeColor } from "../../../shared/theme/appTheme";

describe("PluginIframeHost", () => {
  beforeEach(() => {
    document.documentElement.style.removeProperty("--theme-accent");
    document.documentElement.setAttribute("data-density", "compact");
  });

  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("data-density");
    document.documentElement.removeAttribute("data-color-scheme");
    document.documentElement.style.removeProperty("--theme-accent");
  });

  it("embeds initial SDK params without losing tokens and syncs live updates via postMessage", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const postMessage = vi.fn();

    function Harness() {
      const [language, setLanguage] = useState<FrontendLanguage>("zh_CN");
      const [entityId, setEntityId] = useState("Alice");
      return (
        <QueryClientProvider client={queryClient}>
          <I18nProvider language={language}>
            <div data-density="compact">
              <button onClick={() => setLanguage("en")} type="button">
                Switch Lang
              </button>
              <button onClick={() => setEntityId("Bob")} type="button">
                Switch Entity
              </button>
              <PluginIframeHost
                context={{ entityId, entityType: "character", page: "character" }}
                frontendUrl="/api/plugins/demo/frontend/panel/?pluginId=demo&pageId=panel&shinsekai_bridge_token=tok123"
                maxHeight={500}
                minHeight={160}
                pluginId="demo"
                slot="body"
                surface="section"
                title="Demo Frame"
              />
            </div>
          </I18nProvider>
        </QueryClientProvider>
      );
    }

    render(<Harness />);
    const iframe = screen.getByTitle("Demo Frame") as HTMLIFrameElement;
    const initialSrc = iframe.getAttribute("src") ?? "";
    const parsed = new URL(initialSrc, "http://127.0.0.1");

    const skeleton = screen.getByRole("status", { name: "正在加载插件区块..." });
    expect(skeleton).toHaveAttribute("data-skeleton-loader", "section");
    expect(iframe).toHaveClass("plugin-iframe-host__frame--loading");
    expect(iframe.closest(".plugin-iframe-host")).toHaveAttribute("data-iframe-loaded", "false");

    expect(parsed.pathname).toBe("/api/plugins/demo/frontend/panel/");
    expect(parsed.searchParams.get("shinsekai_bridge_token")).toBe("tok123");
    expect(parsed.searchParams.get("surface")).toBe("section");
    expect(parsed.searchParams.get("lang")).toBe("zh_CN");
    expect(parsed.searchParams.get("density")).toBe("compact");
    expect(parsed.searchParams.get("entityId")).toBe("Alice");
    expect(iframe.getAttribute("sandbox")).toBe("allow-forms allow-same-origin allow-scripts allow-downloads");
    expect(iframe.getAttribute("allow")).toBe("microphone; camera; autoplay; clipboard-read; clipboard-write");

    Object.defineProperty(iframe, "contentWindow", { configurable: true, value: { postMessage } });
    await act(async () => {
      iframe.dispatchEvent(new Event("load"));
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(iframe).not.toHaveClass("plugin-iframe-host__frame--loading");
    expect(iframe.closest(".plugin-iframe-host")).toHaveAttribute("data-iframe-loaded", "true");
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ __shinsekai: "plugin-host", type: "theme.change" }),
      window.location.origin,
    );

    postMessage.mockClear();
    await act(async () => {
      document.documentElement.setAttribute("data-color-scheme", "dark");
    });

    expect(iframe.getAttribute("src")).toBe(initialSrc);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        __shinsekai: "plugin-host",
        theme: expect.objectContaining({ colorScheme: "dark" }),
        type: "theme.change",
      }),
      window.location.origin,
    );

    postMessage.mockClear();
    await act(async () => {
      document.documentElement.setAttribute("data-color-scheme", "light");
    });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        __shinsekai: "plugin-host",
        theme: expect.objectContaining({ colorScheme: "light" }),
        type: "theme.change",
      }),
      window.location.origin,
    );

    postMessage.mockClear();
    await act(async () => {
      applyThemeColor("#336699");
      screen.getByRole("button", { name: "Switch Lang" }).click();
      screen.getByRole("button", { name: "Switch Entity" }).click();
    });

    // Live updates must NOT reload iframe src or re-show skeleton
    expect(iframe.getAttribute("src")).toBe(initialSrc);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ __shinsekai: "plugin-host", language: "en", type: "locale.change" }),
      window.location.origin,
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        __shinsekai: "plugin-host",
        context: expect.objectContaining({ entityId: "Bob" }),
        type: "context.change",
      }),
      window.location.origin,
    );

    // Resize messages clamp within [minHeight, maxHeight] and ignore foreign origins
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { __shinsekai: "plugin-host", height: 999, type: "resize" },
          origin: window.location.origin,
          source: iframe.contentWindow,
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { __shinsekai: "plugin-host", height: 220, type: "resize" },
          origin: "https://evil.example",
          source: iframe.contentWindow,
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { __shinsekai: "plugin-host", targets: ["characters", "templates"], type: "refresh" },
          origin: window.location.origin,
          source: iframe.contentWindow,
        }),
      );
    });

    expect(iframe.style.height).toBe("500px");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["characters"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["templates"] });
  });

  it("re-shows page skeleton across A -> B -> A URL transitions and clears on error", () => {
    function SwitchHarness() {
      const [page, setPage] = useState("alpha");
      return (
        <I18nProvider language="en">
          <button onClick={() => setPage("beta")} type="button">
            Go Beta
          </button>
          <button onClick={() => setPage("alpha")} type="button">
            Go Alpha
          </button>
          <PluginIframeHost frontendUrl={`/api/plugins/demo/frontend/${page}/`} surface="page" title="Switch Frame" />
        </I18nProvider>
      );
    }

    render(<SwitchHarness />);
    const iframe = screen.getByTitle("Switch Frame") as HTMLIFrameElement;

    const initialSkeleton = screen.getByRole("status", { name: "Loading plugin page…" });
    expect(initialSkeleton).toHaveAttribute("data-skeleton-loader", "page");

    fireEvent.load(iframe);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // Switch A -> B without finishing load, then back B -> A: skeleton must reappear for both.
    fireEvent.click(screen.getByRole("button", { name: "Go Beta" }));
    expect(screen.getByRole("status", { name: "Loading plugin page…" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Go Alpha" }));
    expect(screen.getByRole("status", { name: "Loading plugin page…" })).toBeInTheDocument();

    fireEvent.error(iframe);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
