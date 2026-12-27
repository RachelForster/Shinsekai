import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MobileSettingsHub } from "../../../app/shell/MobileSettingsHub";
import { getAppConfig } from "../../../entities/config/repository";
import { I18nProvider } from "../../../shared/i18n";
import type { P2pConnectionSnapshot } from "../../../shared/platform/p2pConnectionManager";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";
import { applyColorScheme } from "../../../shared/theme/colorScheme";

const p2p = vi.hoisted(() => ({
  listeners: new Set<(snapshot: { state: string }) => void>(),
  state: "idle",
}));

const viewport = vi.hoisted(() => ({ isPhone: true }));

vi.mock("../../../app/shell/useAppUpdateInfo", () => ({ useAppUpdateInfo: () => ({}) }));
vi.mock("../../../shared/hooks/useIsPhoneViewport", () => ({ useIsPhoneViewport: () => viewport.isPhone }));
vi.mock("../../../features/runtime-mode/RuntimeModeDialog", () => ({ RuntimeModeDialog: () => null }));
vi.mock("../../../entities/config/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/config/repository")>()),
  getAppConfig: vi.fn(),
}));
vi.mock("../../../shared/platform/p2pConnectionManager", () => ({
  p2pConnectionManager: {
    getSnapshot: () => ({ state: p2p.state }),
    subscribe: (listener: (snapshot: { state: string }) => void) => {
      p2p.listeners.add(listener);
      return () => p2p.listeners.delete(listener);
    },
  },
}));

function setP2pState(state: P2pConnectionSnapshot["state"]) {
  p2p.state = state;
  p2p.listeners.forEach((listener) => listener({ state }));
}

function pairWithPc(transportType: "iroh" | "lan") {
  vi.spyOn(runtimeTarget, "canConnectRemotePc").mockReturnValue(true);
  vi.spyOn(runtimeTarget, "isRemotePcActive").mockReturnValue(true);
  vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(false);
  vi.spyOn(runtimeTarget, "getRemoteBridgeConfig").mockReturnValue({
    mode: "remote-pc",
    token: "",
    transportType,
    url: "",
  } as ReturnType<typeof runtimeTarget.getRemoteBridgeConfig>);
}

function ApiPage() {
  return <p>AI services {JSON.stringify(useLocation().state)}</p>;
}

function renderHub(openAssistant = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <MemoryRouter
          future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
          initialEntries={[{ pathname: "/", state: { assistantOpen: true } }]}
        >
          <Routes>
            <Route element={<Outlet context={{ openAssistant }} />}>
              <Route element={<MobileSettingsHub />} index />
              <Route element={<ApiPage />} path="settings/api" />
            </Route>
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return openAssistant;
}

describe("MobileSettingsHub", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    viewport.isPhone = true;
    p2p.state = "idle";
    p2p.listeners.clear();
    vi.mocked(getAppConfig).mockReturnValue(new Promise(() => undefined));
  });

  it("says the PC is connected only while the link is up", () => {
    pairWithPc("iroh");
    p2p.state = "connected";
    renderHub();
    expect(screen.getByText("Connected")).toBeInTheDocument();

    act(() => setP2pState("reconnecting"));
    expect(screen.getByText("Connecting…")).toBeInTheDocument();

    act(() => setP2pState("idle"));
    expect(screen.getByText("Paired, but not connected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage" })).toBeInTheDocument();
  });

  it("judges a PC on the local network by whether it answers", async () => {
    pairWithPc("lan");
    vi.mocked(getAppConfig).mockRejectedValue(new Error("unreachable"));
    renderHub();

    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    expect(await screen.findByText("Paired, but not connected")).toBeInTheDocument();
  });

  it("offers the assistant and the other extensions only with a PC behind them", () => {
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);
    renderHub();
    expect(screen.queryByRole("button", { name: "AI Assistant" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Extensions" })).not.toBeInTheDocument();
  });

  it("opens the assistant when a PC is connected", () => {
    pairWithPc("iroh");
    const openAssistant = renderHub();

    fireEvent.click(screen.getByRole("button", { name: "AI Assistant" }));

    expect(openAssistant).toHaveBeenCalledOnce();
  });

  it("hands over to the AI services page on a wide screen, with an open assistant still open", async () => {
    viewport.isPhone = false;
    renderHub();

    expect(await screen.findByText('AI services {"assistantOpen":true}')).toBeInTheDocument();
  });

  it("marks the language in use in the language sheet", () => {
    renderHub();
    fireEvent.click(screen.getByRole("button", { name: /^Language/ }));

    const rows = within(screen.getByRole("dialog")).getAllByRole("button");
    expect(rows.filter((row) => row.getAttribute("aria-current") === "true")).toHaveLength(1);
    expect(rows.find((row) => row.getAttribute("aria-current") === "true")).toHaveTextContent("English");
  });

  it("names the appearance in use and changes it from the sheet", () => {
    applyColorScheme("system");
    renderHub();
    const row = screen.getByRole("button", { name: /^Appearance/ });
    expect(row).toHaveTextContent("Follow the system");
    fireEvent.click(row);

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "Dusk" }));

    expect(screen.getByRole("button", { hidden: true, name: /^Appearance/ })).toHaveTextContent("Dusk");
    expect(document.documentElement).toHaveAttribute("data-color-palette", "dusk");
    applyColorScheme("system");
  });
});
