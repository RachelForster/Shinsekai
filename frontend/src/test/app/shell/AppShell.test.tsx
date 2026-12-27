import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HashRouter, MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "../../../app/shell/AppShell";
import { useAppShellOutletContext } from "../../../shared/hooks/useAppShellOutletContext";
import { I18nProvider } from "../../../shared/i18n";

vi.mock("../../../features/plugin-manager/PluginStandaloneKeepAliveHost", () => ({
  PluginStandaloneKeepAliveHost: () => null,
}));

vi.mock("../../../app/shell/StartupUpdatePrompt", () => ({
  StartupUpdatePrompt: ({
    onStateChange,
  }: {
    onStateChange: (state: { checkComplete: boolean; open: boolean }) => void;
  }) => (
    <div data-testid="startup-update-prompt">
      <button onClick={() => onStateChange({ checkComplete: true, open: false })} type="button">
        Finish update check
      </button>
      <button onClick={() => onStateChange({ checkComplete: true, open: true })} type="button">
        Show update
      </button>
    </div>
  ),
}));

vi.mock("../../../features/release-highlights/FeatureHighlightsPrompt", () => ({
  FeatureHighlightsPrompt: ({ enabled }: { enabled: boolean }) => (
    <div data-enabled={enabled} data-testid="feature-highlights-prompt" />
  ),
}));

vi.mock("../../../features/agent/AgentDrawer", () => ({
  AgentDrawer: ({ onClose, open }: { onClose: () => void; open: boolean }) =>
    open ? (
      <aside aria-label="Assistant drawer mock" role="dialog">
        <button onClick={onClose} type="button">
          Close drawer
        </button>
      </aside>
    ) : null,
}));

function PhoneRow() {
  const shell = useAppShellOutletContext();
  return (
    <button onClick={shell?.openAssistant} type="button">
      Open assistant
    </button>
  );
}

describe("AppShell", () => {
  // The window's code is read on first use; a busy machine needs longer for that than one lookup waits.
  beforeAll(async () => {
    await import("../../../features/character-talk/CharacterTalkWindow");
  }, 30_000);

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ stargazers_count: 3 }),
        ok: true,
      }),
    );
  });

  it("renders routed content and toggles the lazy assistant drawer", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <I18nProvider language="en">
          <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={["/"]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route
                  index
                  element={
                    <div>
                      Workspace content
                      <PhoneRow />
                    </div>
                  }
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("Workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("startup-update-prompt")).toBeInTheDocument();
    expect(screen.getByTestId("feature-highlights-prompt")).toHaveAttribute("data-enabled", "false");
    fireEvent.click(screen.getByRole("button", { name: "Finish update check" }));
    expect(screen.getByTestId("feature-highlights-prompt")).toHaveAttribute("data-enabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Show update" }));
    expect(screen.getByTestId("feature-highlights-prompt")).toHaveAttribute("data-enabled", "false");
    fireEvent.click(await screen.findByRole("button", { name: /^Quick chat with / }));
    expect(await screen.findByRole("dialog", { name: "Quick chat" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "AI Assistant" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));

    expect(await screen.findByRole("dialog", { name: "Assistant drawer mock" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close drawer" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Assistant drawer mock" })).not.toBeInTheDocument(),
    );
  });

  it("closes the assistant with the browser's back button and stays on the page", async () => {
    window.history.replaceState(null, "", "/#/start");
    function StartPage() {
      const navigate = useNavigate();
      return (
        <button onClick={() => navigate("/hub")} type="button">
          Open hub
        </button>
      );
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider language="en">
          <HashRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
            <Routes>
              <Route element={<AppShell />}>
                <Route element={<StartPage />} path="start" />
                <Route element={<PhoneRow />} path="hub" />
              </Route>
            </Routes>
          </HashRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    const assistant = () => screen.queryByRole("dialog", { name: "Assistant drawer mock" });
    const openAssistant = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Open assistant" }));
      expect(await screen.findByRole("dialog", { name: "Assistant drawer mock" })).toBeInTheDocument();
    };
    fireEvent.click(screen.getByRole("button", { name: "Open hub" }));

    await openAssistant();
    act(() => window.history.back());
    await waitFor(() => expect(assistant()).not.toBeInTheDocument());
    expect(window.location.hash).toBe("#/hub");

    // Its own close button takes that step back too, and only that one when a second tap lands before it is gone.
    await openAssistant();
    const go = vi.spyOn(window.history, "go");
    const close = screen.getByRole("button", { name: "Close drawer" });
    window.addEventListener("popstate", () => close.click(), { once: true });
    fireEvent.click(close);
    await waitFor(() => expect(assistant()).not.toBeInTheDocument());
    expect(go).toHaveBeenCalledOnce();
    expect(window.location.hash).toBe("#/hub");
    act(() => window.history.back());
    expect(await screen.findByRole("button", { name: "Open hub" })).toBeInTheDocument();
    expect(assistant()).not.toBeInTheDocument();
  });

  it("applies full-bleed outlet class only on standalone plugin page routes", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function RouteSwitcher() {
      const navigate = useNavigate();
      return (
        <div>
          <button onClick={() => navigate("/settings/plugins")} type="button">
            Go plugins
          </button>
          <button onClick={() => navigate("/settings/plugins/doki_chat/doki_chat")} type="button">
            Go doki
          </button>
        </div>
      );
    }

    render(
      <QueryClientProvider client={client}>
        <I18nProvider language="en">
          <MemoryRouter
            future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
            initialEntries={["/settings/plugins/doki_chat/doki_chat"]}
          >
            <Routes>
              <Route element={<AppShell />} path="/settings">
                <Route element={<RouteSwitcher />} path="plugins" />
                <Route element={<RouteSwitcher />} path="plugins/:pluginId/:pageId" />
              </Route>
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );

    const main = screen.getByRole("main");
    expect(main).toHaveClass("content-outlet", "content-outlet--fullbleed");

    fireEvent.click(screen.getByRole("button", { name: "Go plugins" }));
    await waitFor(() => {
      expect(main).toHaveClass("content-outlet");
      expect(main).not.toHaveClass("content-outlet--fullbleed");
    });

    fireEvent.click(screen.getByRole("button", { name: "Go doki" }));
    await waitFor(() => {
      expect(main).toHaveClass("content-outlet", "content-outlet--fullbleed");
    });
  });

  function renderOnPhone(path: string, backgrounds: ReactNode = <div>Page body</div>) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      addEventListener: () => undefined,
      addListener: () => undefined,
      dispatchEvent: () => false,
      matches: query.includes("max-width: 760px"),
      media: query,
      onchange: null,
      removeEventListener: () => undefined,
      removeListener: () => undefined,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <I18nProvider language="en">
          <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={[path]}>
            <Routes>
              <Route element={<AppShell />} path="/settings">
                <Route element={<div>Page body</div>} path="plugins" />
                <Route element={<div>Page body</div>} path="onboarding" />
                <Route element={<div>Page body</div>} path="tools" />
                <Route element={<div>Page body</div>} path="music-cover" />
                <Route element={backgrounds} path="backgrounds" />
                <Route element={<div>Page body</div>} path="effects" />
                <Route element={<div>Settings hub</div>} path="more" />
              </Route>
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
  }

  it.each([
    ["/settings/plugins", "Plugins"],
    ["/settings/onboarding", "Guide"],
    ["/settings/tools", "Tools"],
    ["/settings/music-cover", "Music cover"],
  ])("on a phone, opens %s as a screen under Settings with a way back and no tabs", async (path, title) => {
    try {
      renderOnPhone(path);

      expect(document.querySelector(".m3-top-app-bar__title")).toHaveTextContent(title);
      expect(screen.queryByRole("navigation", { name: "System subnavigation" })).not.toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Asset types" })).not.toBeInTheDocument();
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-mobile-tab-bar", "hidden");

      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      expect(await screen.findByText("Settings hub")).toBeInTheDocument();
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-mobile-tab-bar", "shown");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["/settings/backgrounds", "Backgrounds"],
    ["/settings/effects", "Effects"],
  ])("on a phone, titles %s as Assets and marks its kind in the segment", (path, kind) => {
    try {
      renderOnPhone(path);

      expect(document.querySelector(".m3-top-app-bar__title")).toHaveTextContent("Assets");
      const segment = screen.getByRole("navigation", { name: "Asset types" });
      expect(within(segment).getByRole("link", { name: kind })).toHaveAttribute("aria-current", "page");
      expect(within(segment).getAllByRole("link")).toHaveLength(3);
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-mobile-tab-bar", "shown");
      const tabs = screen.getByRole("navigation", { name: "Mobile bottom navigation" });
      expect(within(tabs).getByRole("link", { name: "Assets" })).toHaveAttribute("aria-current", "page");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("on a phone, shows one item of an asset list as its own screen without the segment or the tabs", () => {
    try {
      renderOnPhone("/settings/backgrounds?open=1");

      expect(screen.queryByRole("navigation", { name: "Asset types" })).not.toBeInTheDocument();
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-mobile-tab-bar", "hidden");
      expect(screen.getByRole("button", { name: "Backgrounds" })).toHaveClass("m3-top-app-bar__back");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("on a phone, opens an item at its top and returns to the same place in the list", async () => {
    function BackgroundsPage() {
      const navigate = useNavigate();
      return (
        <button onClick={() => navigate("/settings/backgrounds?open=1")} type="button">
          Open item
        </button>
      );
    }
    try {
      renderOnPhone("/settings/backgrounds", <BackgroundsPage />);
      const outlet = screen.getByRole("main");
      outlet.scrollTop = 900;
      fireEvent.scroll(outlet);

      fireEvent.click(screen.getByRole("button", { name: "Open item" }));
      const back = await screen.findByRole("button", { name: "Backgrounds" });
      expect(outlet.scrollTop).toBe(0);
      outlet.scrollTop = 300;
      fireEvent.scroll(outlet);

      fireEvent.click(back);
      await screen.findByRole("navigation", { name: "Asset types" });
      expect(outlet.scrollTop).toBe(900);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
