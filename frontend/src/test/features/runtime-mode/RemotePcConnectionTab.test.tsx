import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { P2pConnectionBanner } from "../../../features/runtime-mode/P2pConnectionBanner";
import { RemotePcConnectionTab } from "../../../features/runtime-mode/RemotePcConnectionTab";
import { RuntimeModeDialog } from "../../../features/runtime-mode/RuntimeModeDialog";
import { I18nProvider } from "../../../shared/i18n";
import type { P2pConnectionSnapshot } from "../../../shared/platform/p2pConnectionManager";
import type { RemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";
import { ToastProvider } from "../../../shared/ui";

const {
  mockPairWithUri,
  mockConnectNow,
  mockDisconnectManual,
  mockUnbind,
  mockSwitchToLanOrStandalone,
  mockSetAutoConnect,
  mockSaveRemoteConfig,
  mockTestRemotePcBridge,
  mockResetPlatformForModeSwitch,
  state,
} = vi.hoisted(() => ({
  mockPairWithUri: vi.fn(),
  mockConnectNow: vi.fn(),
  mockDisconnectManual: vi.fn(),
  mockUnbind: vi.fn(),
  mockSwitchToLanOrStandalone: vi.fn(),
  mockSetAutoConnect: vi.fn(),
  mockSaveRemoteConfig: vi.fn(),
  mockTestRemotePcBridge: vi.fn(),
  mockResetPlatformForModeSwitch: vi.fn(),
  state: {
    runtimeTarget: "mobile" as "mobile" | "web" | "desktop" | "toy",
    snapshot: {
      state: "idle",
      pathType: "unknown",
      rttMs: null,
      pcEndpointId: "pc-1234567890",
      pcName: "Desk PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      localBaseUrl: "",
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
      retryAttempt: 0,
      nextRetryAt: null,
      relayDataSaver: false,
    } as P2pConnectionSnapshot,
    config: {
      mode: "remote-pc",
      url: "",
      token: "",
      transportType: "iroh",
      pcEndpointId: "pc-1234567890",
      pcName: "Desk PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      autoConnect: true,
    } as RemoteBridgeConfig,
    listener: null as ((snap: P2pConnectionSnapshot) => void) | null,
  },
}));

vi.mock("../../../shared/desktop/p2pApi", () => ({
  isTauriP2pAvailable: () => false,
}));

vi.mock("../../../shared/platform/p2pConnectionManager", () => ({
  p2pConnectionManager: {
    getSnapshot: () => state.snapshot,
    subscribe: (cb: (snap: P2pConnectionSnapshot) => void) => {
      state.listener = cb;
      return () => {
        state.listener = null;
      };
    },
    scanAndPair: vi.fn(),
    pairWithUri: (uri: string) => mockPairWithUri(uri),
    connectNow: () => mockConnectNow(),
    disconnectManual: () => mockDisconnectManual(),
    unbind: () => mockUnbind(),
    switchToLanOrStandalone: (params: { mode: "standalone" | "remote-pc"; url: string; token: string }) =>
      mockSwitchToLanOrStandalone(params),
    setAutoConnect: (enabled: boolean) => mockSetAutoConnect(enabled),
  },
}));

vi.mock("../../../shared/platform/runtimeTarget", () => ({
  RUNTIME_MODE_CHANGE_EVENT: "shinsekai:runtime-mode-change",
  getRuntimeTarget: () => state.runtimeTarget,
  getRemoteBridgeConfig: () => state.config,
  saveRemoteBridgeConfig: (patch: Partial<RemoteBridgeConfig>) => {
    state.config = { ...state.config, ...patch };
    mockSaveRemoteConfig(patch);
    return state.config;
  },
  isRemotePcActive: () =>
    state.config.mode === "remote-pc" &&
    Boolean(state.config.transportType === "iroh" ? state.config.pcEndpointId : state.config.url),
  getActiveRemoteEndpoint: () => null,
}));

vi.mock("../../../shared/platform/standalone", () => ({
  testRemotePcBridge: (input: { bridgeUrl: string; token?: string }) => mockTestRemotePcBridge(input),
}));

vi.mock("../../../shared/platform/platform", () => ({
  resetPlatformForModeSwitch: () => mockResetPlatformForModeSwitch(),
}));

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <ToastProvider>
          <RemotePcConnectionTab />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function renderDialog(initialTransport?: "p2p" | "lan") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const result = render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <ToastProvider>
          <RuntimeModeDialog initialTransport={initialTransport} onClose={onClose} open />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { ...result, onClose };
}

describe("RemotePcConnectionTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.config = {
      mode: "remote-pc",
      url: "",
      token: "",
      transportType: "iroh",
      pcEndpointId: "pc-1234567890",
      pcName: "Desk PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      autoConnect: true,
    };
    state.snapshot = {
      state: "connected",
      pathType: "relay",
      rttMs: 42,
      pcEndpointId: "pc-1234567890",
      pcName: "Desk PC",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      localBaseUrl: "http://127.0.0.1:50005",
      errorCode: null,
      errorI18nKey: null,
      errorMessage: null,
      retryAttempt: 0,
      nextRetryAt: null,
      relayDataSaver: true,
    };
    mockPairWithUri.mockResolvedValue(state.snapshot);
    mockConnectNow.mockResolvedValue(state.snapshot);
    mockDisconnectManual.mockResolvedValue({ ...state.snapshot, state: "idle", relayDataSaver: false });
    mockUnbind.mockResolvedValue({ ...state.snapshot, state: "idle", pcEndpointId: "", pcName: "" });
    mockSwitchToLanOrStandalone.mockImplementation(
      async (params: { mode: "standalone" | "remote-pc"; url: string; token: string }) => {
        state.config = {
          ...state.config,
          mode: params.mode,
          transportType: "lan",
          url: params.url,
          token: params.token,
        };
        mockSaveRemoteConfig({ mode: params.mode, transportType: "lan", url: params.url, token: params.token });
        mockResetPlatformForModeSwitch();
        return { ...state.snapshot, state: "idle" };
      },
    );
    mockSetAutoConnect.mockImplementation((enabled: boolean) => {
      state.config = { ...state.config, autoConnect: enabled };
      return state.snapshot;
    });
    mockTestRemotePcBridge.mockResolvedValue({ ok: true, characterCount: 2, message: "OK (2 characters)" });
    state.runtimeTarget = "mobile";
  });

  it("displays connected status, relay data saver notice, validates URI, and switches to LAN tab", async () => {
    renderTab();

    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText(/Relay · 42 ms/)).toBeInTheDocument();
    expect(screen.getByText(/save bandwidth/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText("shinsekai://pair?v=1&eid=...");
    fireEvent.change(input, { target: { value: "https://invalid.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Pair" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Invalid pairing URI/i);
    expect(mockPairWithUri).not.toHaveBeenCalled();

    const validUri =
      "shinsekai://pair?v=1&eid=pc-1234567890&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F&code=123456&exp=1999999999";
    fireEvent.change(input, { target: { value: validUri } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Pair" }));
    await waitFor(() => expect(mockPairWithUri).toHaveBeenCalledWith(validUri));

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(mockDisconnectManual).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Unbind" }));
    await waitFor(() => expect(mockUnbind).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("tab", { name: "LAN Direct" }));
    expect(screen.getByPlaceholderText("http://192.168.1.100:8787")).toBeInTheDocument();
  });

  it("renders RuntimeModeDialog with only P2P Remote and LAN Direct tabs and no duplicate settings", () => {
    renderDialog();

    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent?.trim());
    expect(tabs).toEqual(["P2P Remote", "LAN Direct"]);
    expect(screen.queryByRole("tab", { name: /API Keys/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Characters/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Full settings/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("supports testing LAN connection, connecting to desktop backend, and switching back to standalone", async () => {
    state.config = {
      mode: "standalone",
      url: "",
      token: "",
      transportType: "lan",
      pcEndpointId: "",
      pcName: "",
      relayUrl: "",
      autoConnect: true,
    };

    renderDialog("lan");

    const urlInput = screen.getByPlaceholderText("http://192.168.1.100:8787");
    const tokenInput = screen.getByPlaceholderText("Leave empty if none");
    fireEvent.change(urlInput, { target: { value: "http://192.168.1.42:8787/" } });
    fireEvent.change(tokenInput, { target: { value: "secret-token" } });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() =>
      expect(mockTestRemotePcBridge).toHaveBeenCalledWith({
        bridgeUrl: "http://192.168.1.42:8787/",
        token: "secret-token",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("OK (2 characters)");

    fireEvent.click(screen.getByRole("button", { name: "Connect to desktop backend" }));
    await waitFor(() =>
      expect(mockSwitchToLanOrStandalone).toHaveBeenCalledWith({
        mode: "remote-pc",
        url: "http://192.168.1.42:8787",
        token: "secret-token",
      }),
    );
    expect(mockResetPlatformForModeSwitch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Switch back to standalone mode" }));
    await waitFor(() =>
      expect(mockSwitchToLanOrStandalone).toHaveBeenCalledWith({
        mode: "standalone",
        url: "http://192.168.1.42:8787",
        token: "secret-token",
      }),
    );
    expect(mockResetPlatformForModeSwitch).toHaveBeenCalledTimes(2);
  });

  it("delegates auto-reconnect toggle to p2pConnectionManager.setAutoConnect", () => {
    renderTab();

    const toggle = screen.getByRole("checkbox", { name: /Auto-reconnect/i });
    fireEvent.click(toggle);
    expect(mockSetAutoConnect).toHaveBeenCalledWith(false);
  });

  it("renders stage P2pConnectionBanner only during non-connected active states and opens recovery modal", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderBanner = () =>
      render(
        <QueryClientProvider client={client}>
          <I18nProvider language="en">
            <ToastProvider>
              <P2pConnectionBanner variant="stage" />
            </ToastProvider>
          </I18nProvider>
        </QueryClientProvider>,
      );

    state.snapshot = { ...state.snapshot, state: "connected" };
    renderBanner();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    state.snapshot = { ...state.snapshot, state: "reconnecting", retryAttempt: 2 };
    act(() => {
      state.listener?.(state.snapshot);
    });
    const statusBanner = screen.getByRole("status");
    expect(statusBanner).toHaveAttribute("data-variant", "stage");
    expect(statusBanner).toHaveTextContent(/Reconnecting to PC \(attempt 2\)/);

    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(mockConnectNow).toHaveBeenCalledTimes(1);

    state.snapshot = { ...state.snapshot, state: "auth_revoked", retryAttempt: 0 };
    act(() => {
      state.listener?.(state.snapshot);
    });
    fireEvent.click(screen.getByRole("button", { name: "Re-pair" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
