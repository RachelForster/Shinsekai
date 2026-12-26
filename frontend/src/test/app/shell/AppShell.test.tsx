import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "../../../app/shell/AppShell";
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

describe("AppShell", () => {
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
                <Route index element={<div>Workspace content</div>} />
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
    fireEvent.click(screen.getByRole("button", { name: "AI Assistant" }));

    expect(await screen.findByRole("dialog", { name: "Assistant drawer mock" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close drawer" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Assistant drawer mock" })).not.toBeInTheDocument(),
    );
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

  it("applies full-bleed outlet class on instant message tab but not chats or new chat setup", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function TemplatesRouteSwitcher() {
      const navigate = useNavigate();
      return (
        <div>
          <button onClick={() => navigate("/settings/templates")} type="button">
            Go chats
          </button>
          <button onClick={() => navigate("/settings/templates?tab=im")} type="button">
            Go im
          </button>
          <button onClick={() => navigate("/settings/templates?tab=new&mode=normal")} type="button">
            Go setup
          </button>
          <button onClick={() => navigate("/settings/templates?tab=im&conversation=conv-1")} type="button">
            Go im conv
          </button>
        </div>
      );
    }

    render(
      <QueryClientProvider client={client}>
        <I18nProvider language="en">
          <MemoryRouter
            future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
            initialEntries={["/settings/templates?tab=im"]}
          >
            <Routes>
              <Route element={<AppShell />} path="/settings">
                <Route element={<TemplatesRouteSwitcher />} path="templates" />
              </Route>
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );

    const main = screen.getByRole("main");
    expect(main).toHaveClass("content-outlet", "content-outlet--fullbleed");

    fireEvent.click(screen.getByRole("button", { name: "Go chats" }));
    await waitFor(() => {
      expect(main).not.toHaveClass("content-outlet--fullbleed");
    });

    fireEvent.click(screen.getByRole("button", { name: "Go setup" }));
    await waitFor(() => {
      expect(main).not.toHaveClass("content-outlet--fullbleed");
    });

    fireEvent.click(screen.getByRole("button", { name: "Go im conv" }));
    await waitFor(() => {
      expect(main).not.toHaveClass("content-outlet--fullbleed");
    });

    fireEvent.click(screen.getByRole("button", { name: "Go im" }));
    await waitFor(() => {
      expect(main).toHaveClass("content-outlet", "content-outlet--fullbleed");
    });
  });

  it.each([
    ["/settings/plugins", "Plugins", "Plugins"],
    ["/settings/onboarding", "Guide", null],
    ["/settings/tools", "Tools", null],
    ["/settings/music-cover", "Music cover", null],
  ])("on a phone, titles %s in the top bar and marks its system tab", (path, title, tab) => {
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

    try {
      render(
        <QueryClientProvider client={client}>
          <I18nProvider language="en">
            <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={[path]}>
              <Routes>
                <Route element={<AppShell />} path="/settings">
                  <Route element={<div>Page body</div>} path="plugins" />
                  <Route element={<div>Page body</div>} path="onboarding" />
                  <Route element={<div>Page body</div>} path="tools" />
                  <Route element={<div>Page body</div>} path="music-cover" />
                </Route>
              </Routes>
            </MemoryRouter>
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(document.querySelector(".m3-top-app-bar__title")).toHaveTextContent(title);
      const subnav = screen.queryByRole("navigation", { name: "System subnavigation" });
      if (tab === null) {
        expect(subnav).not.toBeInTheDocument();
      } else {
        expect(within(subnav as HTMLElement).getByRole("link", { name: tab })).toHaveAttribute("aria-current", "page");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
