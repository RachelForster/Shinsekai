import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  mockScanAndPair,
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
  mockScanAndPair: vi.fn(),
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
    scanAvailable: false,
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
  isTauriP2pAvailable: () => state.scanAvailable,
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
    scanAndPair: () => mockScanAndPair(),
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
    state.scanAvailable = false;
  });

  function emit(patch: Partial<P2pConnectionSnapshot>) {
    state.snapshot = { ...state.snapshot, ...patch };
    act(() => state.listener?.(state.snapshot));
  }

  it("says who it is connected to and how, and disconnects with the one main button", async () => {
    renderTab();

    expect(screen.getByRole("heading", { name: "Desk PC" })).toBeInTheDocument();
    expect(screen.getByText("Connected · Relay · 42 ms")).toBeInTheDocument();
    expect(screen.getByText(/save bandwidth/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(mockDisconnectManual).toHaveBeenCalledTimes(1));
  });

  it("validates a pasted link before pairing with it", async () => {
    renderTab();
    const row = screen.getByRole("button", { name: "Paste a pairing link" });
    expect(row).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(row);

    const input = screen.getByPlaceholderText("shinsekai://pair?v=1&eid=...");
    expect(screen.getByRole("button", { name: "Pair" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "https://invalid.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    // Under the field too: the top of the sheet is out of sight from here.
    const form = screen.getByRole("region", { name: "Paste a pairing link" });
    expect(await within(form).findByRole("alert")).toHaveTextContent(/Invalid pairing URI/i);
    expect(mockPairWithUri).not.toHaveBeenCalled();

    const validUri =
      "shinsekai://pair?v=1&eid=pc-1234567890&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F&code=123456&exp=1999999999";
    fireEvent.change(input, { target: { value: validUri } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    await waitFor(() => expect(mockPairWithUri).toHaveBeenCalledWith(validUri));
  });

  it("asks before it forgets the paired computer", async () => {
    renderTab();

    fireEvent.click(screen.getByRole("button", { name: "Unpair" }));
    const question = screen.getByRole("dialog", { name: "Unpair this PC?" });
    expect(question).toHaveTextContent("Desk PC");
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockUnbind).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Unpair" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Unpair" }));
    await waitFor(() => expect(mockUnbind).toHaveBeenCalledTimes(1));
  });

  it("offers the one thing that helps in each state of the link", async () => {
    renderTab();

    emit({ pathType: "unknown", relayDataSaver: false, state: "connecting" });
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(mockDisconnectManual).toHaveBeenCalledTimes(1));

    emit({ nextRetryAt: Date.now() + 30_000, retryAttempt: 3, state: "peer_offline" });
    expect(screen.getByText("The PC is offline")).toBeInTheDocument();
    expect(screen.getByText(/Next try in \d+s \(attempt 3\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop trying" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Reconnect now" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Reconnect now" }));
    await waitFor(() => expect(mockConnectNow).toHaveBeenCalledTimes(1));

    emit({ errorMessage: "Access was withdrawn", nextRetryAt: null, retryAttempt: 0, state: "auth_revoked" });
    expect(screen.getByRole("alert")).toHaveTextContent("Access was withdrawn");
    expect(screen.queryByRole("button", { name: "Reconnect now" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("shinsekai://pair?v=1&eid=...")).not.toBeInTheDocument();
    const [pairAgain] = screen.getAllByRole("button", { name: "Paste a pairing link" });
    await waitFor(() => expect(pairAgain).toBeEnabled());
    fireEvent.click(pairAgain);
    expect(screen.getByPlaceholderText("shinsekai://pair?v=1&eid=...")).toBeInTheDocument();
  });

  it("renders RuntimeModeDialog with only the connection and its other ways, and no duplicate settings", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Connect to PC" });
    const ways = within(dialog)
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-expanded"))
      .map((button) => button.querySelector(".pc-connect__row-label")?.textContent);
    expect(ways).toEqual(["Paste a pairing link", "Local network address", "Relay server"]);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /API Keys/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Characters/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Full settings/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("shows the steps on the computer when nothing is paired yet", () => {
    state.config = { ...state.config, mode: "standalone", pcEndpointId: "", pcName: "" };
    state.snapshot = { ...state.snapshot, pcEndpointId: "", pcName: "", relayDataSaver: false, state: "idle" };
    renderTab();

    expect(screen.getByRole("heading", { name: "Connect your PC" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Unpair" })).not.toBeInTheDocument();
    // Without a camera to scan with, the link field is there at once.
    expect(screen.getByPlaceholderText("shinsekai://pair?v=1&eid=...")).toBeInTheDocument();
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
    state.snapshot = { ...state.snapshot, pcEndpointId: "", pcName: "", relayDataSaver: false, state: "idle" };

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
    expect(await screen.findByText("OK (2 characters)")).toHaveAttribute("role", "status");

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(mockSwitchToLanOrStandalone).toHaveBeenCalledWith({
        mode: "remote-pc",
        url: "http://192.168.1.42:8787",
        token: "secret-token",
      }),
    );
    expect(mockResetPlatformForModeSwitch).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("heading", { name: "PC on your network" })).toBeInTheDocument();
    expect(await screen.findByText("Connected")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() =>
      expect(mockSwitchToLanOrStandalone).toHaveBeenCalledWith({
        mode: "standalone",
        url: "http://192.168.1.42:8787",
        token: "secret-token",
      }),
    );
    expect(mockResetPlatformForModeSwitch).toHaveBeenCalledTimes(2);
  });

  it("asks a computer on the network again when it does not answer", async () => {
    state.config = { ...state.config, pcEndpointId: "", transportType: "lan", url: "http://192.168.1.42:8787" };
    state.snapshot = { ...state.snapshot, pcEndpointId: "", pcName: "", relayDataSaver: false, state: "idle" };
    mockTestRemotePcBridge.mockRejectedValueOnce(new Error("HTTP 403: wrong token"));
    renderTab();

    expect(await screen.findByText("This PC does not answer")).toBeInTheDocument();
    expect(screen.getByText("HTTP 403: wrong token")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(mockTestRemotePcBridge).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("HTTP 403: wrong token")).not.toBeInTheDocument();
  });

  it("says why pairing failed while a computer on the network is in use, and can still scan", async () => {
    state.scanAvailable = true;
    state.config = { ...state.config, pcEndpointId: "", transportType: "lan", url: "http://192.168.1.42:8787" };
    state.snapshot = { ...state.snapshot, pcEndpointId: "", pcName: "", relayDataSaver: false, state: "idle" };
    mockScanAndPair.mockRejectedValueOnce(new Error("CAMERA_PERMISSION_DENIED"));
    renderTab();

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/camera/i);
    expect(screen.getByRole("heading", { name: "PC on your network" })).toBeInTheDocument();
  });

  it("goes back to the phone's own models without forgetting the paired computer", async () => {
    renderTab();
    expect(screen.queryByRole("button", { name: "Use this phone's own models" })).not.toBeInTheDocument();

    emit({ relayDataSaver: false, state: "idle" });
    fireEvent.click(screen.getByRole("button", { name: "Use this phone's own models" }));
    await waitFor(() =>
      expect(mockSwitchToLanOrStandalone).toHaveBeenCalledWith({ mode: "standalone", token: "", url: "" }),
    );
    expect(await screen.findByRole("button", { name: "Connect" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Desk PC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this phone's own models" })).not.toBeInTheDocument();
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

  it("leaves opening the connection screen to the chat stage when asked to", () => {
    const onManage = vi.fn();
    state.snapshot = { ...state.snapshot, state: "auth_revoked" };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider language="en">
          <ToastProvider>
            <P2pConnectionBanner onManage={onManage} variant="stage" />
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Re-pair" }));
    fireEvent.click(screen.getByTitle("Connection"));
    expect(onManage).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not repeat on a phone that all is well", () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          addEventListener: vi.fn(),
          matches: query === "(max-width: 760px)",
          removeEventListener: vi.fn(),
        }) as never,
    );
    const banner = () =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider language="en">
            <ToastProvider>
              <P2pConnectionBanner />
            </ToastProvider>
          </I18nProvider>
        </QueryClientProvider>,
      );
    const phone = banner();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    emit({ state: "peer_offline" });
    expect(screen.getByRole("status")).toHaveTextContent("PC is offline");
    phone.unmount();

    media.mockRestore();
    state.snapshot = { ...state.snapshot, state: "connected" };
    banner();
    expect(screen.getByRole("status")).toHaveTextContent("Connected to Desk PC (Relay)");
  });
});
