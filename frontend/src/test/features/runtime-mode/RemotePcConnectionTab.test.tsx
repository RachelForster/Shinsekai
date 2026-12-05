import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RemotePcConnectionTab } from "../../../features/runtime-mode/RemotePcConnectionTab";
import { I18nProvider } from "../../../shared/i18n";
import type { P2pConnectionSnapshot } from "../../../shared/platform/p2pConnectionManager";
import type { RemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";
import { ToastProvider } from "../../../shared/ui";

const { mockPairWithUri, mockConnectNow, mockDisconnectManual, mockUnbind, mockSaveRemoteConfig, state } = vi.hoisted(
  () => ({
    mockPairWithUri: vi.fn(),
    mockConnectNow: vi.fn(),
    mockDisconnectManual: vi.fn(),
    mockUnbind: vi.fn(),
    mockSaveRemoteConfig: vi.fn(),
    state: {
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
  }),
);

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
  },
}));

vi.mock("../../../shared/platform/runtimeTarget", () => ({
  getRemoteBridgeConfig: () => state.config,
  saveRemoteBridgeConfig: (patch: Partial<RemoteBridgeConfig>) => {
    state.config = { ...state.config, ...patch };
    mockSaveRemoteConfig(patch);
    return state.config;
  },
  getActiveRemoteEndpoint: () => null,
}));

vi.mock("../../../shared/platform/standalone", () => ({
  listRemotePcCharacters: vi.fn().mockResolvedValue([]),
  syncCharacterFromRemotePc: vi.fn().mockResolvedValue([]),
  testRemotePcBridge: vi.fn().mockResolvedValue({ message: "OK" }),
}));

vi.mock("../../../shared/platform/platform", () => ({
  resetPlatformForModeSwitch: vi.fn(),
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

describe("RemotePcConnectionTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
});
