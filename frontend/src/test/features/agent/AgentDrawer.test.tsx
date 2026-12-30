import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentDrawer } from "../../../features/agent/AgentDrawer";
import { I18nProvider } from "../../../shared/i18n";
import { createAgentPreviewPlatform } from "../../../shared/platform/agentPreviewPlatform";

const mocks = vi.hoisted(() => ({ getPlatform: vi.fn(), onBackButtonPress: vi.fn() }));
vi.mock("../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: mocks.onBackButtonPress }));

function Address() {
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate(-1)} type="button">
      {useLocation().pathname}
    </button>
  );
}

function renderDrawer(onClose: () => void) {
  const page = (open: boolean) => (
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <MemoryRouter
          future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
          initialEntries={["/hub", "/hub-with-assistant"]}
        >
          <Address />
          <AgentDrawer onClose={onClose} open={open} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const { rerender } = render(page(true));
  return { close: () => rerender(page(false)) };
}

describe("AgentDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPlatform.mockReturnValue({ agent: createAgentPreviewPlatform() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("closes with the Android back button, and lets go of it once closed", async () => {
    const unregister = vi.fn(() => Promise.resolve());
    const setPageClosesOnBack = vi.fn();
    mocks.onBackButtonPress.mockResolvedValue({ unregister });
    vi.stubGlobal("ShinsekaiAndroid", { isAvailable: () => true, setPageClosesOnBack });
    const onClose = vi.fn();
    const drawer = renderDrawer(onClose);
    await vi.waitFor(() => expect(mocks.onBackButtonPress).toHaveBeenCalledOnce());
    expect(setPageClosesOnBack).toHaveBeenLastCalledWith(true);

    act(() => mocks.onBackButtonPress.mock.calls[0][0]({ canGoBack: true }));
    expect(onClose).toHaveBeenCalledOnce();

    drawer.close();
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
    expect(setPageClosesOnBack).toHaveBeenLastCalledWith(false);
  });

  it("gives its place in the history to the page a link opens", async () => {
    renderDrawer(vi.fn());

    fireEvent.click(await screen.findByRole("link", { name: "API" }));
    fireEvent.click(await screen.findByRole("button", { name: "/settings/api" }));

    expect(await screen.findByRole("button", { name: "/hub" })).toBeInTheDocument();
  });
});
