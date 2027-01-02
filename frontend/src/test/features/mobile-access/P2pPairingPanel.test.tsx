import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { configQueryKey } from "../../../entities/config/repository";
import { MobileAccessDialog } from "../../../features/mobile-access/MobileAccessDialog";
import { P2pPairingPanel } from "../../../features/mobile-access/P2pPairingPanel";
import { I18nProvider } from "../../../shared/i18n";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { AppConfig, RemoteAccessConfigDto, RemoteDeviceListDto } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mockGetConfig = vi.fn<() => Promise<RemoteAccessConfigDto>>();
const mockSaveConfig = vi.fn<(patch: Record<string, unknown>) => Promise<RemoteAccessConfigDto>>();
const mockListDevices = vi.fn<() => Promise<RemoteDeviceListDto>>();
const mockDeleteDevice = vi.fn<(id: string) => Promise<{ deleted: boolean }>>();
const mockRenderPairingQr = vi.fn<(uri: string) => Promise<{ uri: string; qrCodeDataUrl: string }>>();

const mockGetP2pHostStatus = vi.fn();
const mockSyncP2pHostConfig = vi.fn();
const mockCreateP2pPairingQr = vi.fn();
const mockRevokeP2pDevice = vi.fn();

vi.mock("../../../shared/platform/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/platform/platform")>();
  return {
    ...actual,
    getPlatform: () => ({
      remote: {
        getConfig: mockGetConfig,
        saveConfig: mockSaveConfig,
        listDevices: mockListDevices,
        revokeDevice: vi.fn(),
        deleteDevice: mockDeleteDevice,
        renderPairingQr: mockRenderPairingQr,
      },
    }),
  };
});

vi.mock("../../../shared/desktop/p2pApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/p2pApi")>();
  return {
    ...actual,
    isTauriP2pAvailable: () => true,
    getP2pHostStatus: () => mockGetP2pHostStatus(),
    syncP2pHostConfig: () => mockSyncP2pHostConfig(),
    createP2pPairingQr: (ttl?: number) => mockCreateP2pPairingQr(ttl),
    revokeP2pDevice: (id: string) => mockRevokeP2pDevice(id),
  };
});

function renderPanel() {
  return render(
    <I18nProvider language="en">
      <ToastProvider>
        <P2pPairingPanel />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("P2pPairingPanel", () => {
  const baseConfig: RemoteAccessConfigDto = {
    enabled: true,
    deviceName: "Home PC",
    bootstrapUrl: "",
    customRelayEnabled: false,
    customRelayUrl: "",
    customRelayQuicPort: 7842,
    defaultRelayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
    defaultRelayQuicPort: 7842,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetConfig.mockResolvedValue(baseConfig);
    mockSaveConfig.mockImplementation(async (patch) => ({ ...baseConfig, ...patch }));
    mockListDevices.mockResolvedValue({
      devices: [
        {
          endpointId: "mobile-peer-1234567890",
          deviceName: "Pixel 9",
          pairedAt: 1700000000,
          lastSeenAt: 1700001000,
          revoked: false,
        },
      ],
      activeEndpointIds: ["mobile-peer-1234567890"],
    });
    mockGetP2pHostStatus.mockResolvedValue({
      running: true,
      endpointId: "pc-endpoint-1234567890",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      relaySource: "builtin",
      connectedPeers: 1,
      allowedDeviceCount: 1,
      pcName: "Home PC",
    });
    mockSyncP2pHostConfig.mockResolvedValue({
      running: false,
      endpointId: "pc-endpoint-1234567890",
      relayUrl: null,
      relaySource: null,
      connectedPeers: 0,
      allowedDeviceCount: 1,
      pcName: "Home PC",
    });
    mockCreateP2pPairingQr.mockResolvedValue({
      uri: "shinsekai://pair?v=1&eid=pc-endpoint-1234567890&relay=https%3A%2F%2Fwww.dreemurr.com.cn%2Fshinsekai%2Fservice%2F&code=654321&exp=1999999999",
      pairCode: "654321",
      endpointId: "pc-endpoint-1234567890",
      relayUrl: "https://www.dreemurr.com.cn/shinsekai/service/",
      expiresAt: Math.floor(Date.now() / 1000) + 300,
      lanHint: "192.168.1.5:8787",
      pcName: "Home PC",
    });
    mockRenderPairingQr.mockResolvedValue({
      uri: "shinsekai://pair?v=1&eid=pc-endpoint-1234567890",
      qrCodeDataUrl: "data:image/png;base64,ZmFrZQ==",
    });
    mockRevokeP2pDevice.mockResolvedValue(undefined);
    mockDeleteDevice.mockResolvedValue({ deleted: true });
  });

  it("renders status, paired devices, generates QR, and handles revoke/delete/toggle", async () => {
    renderPanel();

    await waitFor(() => expect(screen.getByText("Pixel 9")).toBeInTheDocument());
    expect(screen.getByText("Running")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Generate Pairing QR" }));
    await waitFor(() => expect(screen.getByText("654321")).toBeInTheDocument());
    expect(mockCreateP2pPairingQr).toHaveBeenCalledWith(300);
    expect(mockRenderPairingQr).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(mockRevokeP2pDevice).toHaveBeenCalledWith("mobile-peer-1234567890"));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockDeleteDevice).toHaveBeenCalledWith("mobile-peer-1234567890"));
    expect(mockSyncP2pHostConfig).toHaveBeenCalled();

    const toggle = screen.getByRole("checkbox", { name: "Enable P2P Mobile Access" });
    fireEvent.click(toggle);
    await waitFor(() => expect(mockSaveConfig).toHaveBeenCalledWith({ enabled: false }));
  });

  it("surfaces host-sync failure after device deletion and clears error on retry", async () => {
    mockSyncP2pHostConfig.mockRejectedValueOnce(new Error("Host sync failed"));
    renderPanel();

    await waitFor(() => expect(screen.getByText("Pixel 9")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Host sync failed");

    const retryBtn = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryBtn);

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(mockSyncP2pHostConfig).toHaveBeenCalledTimes(2);
  });

  it("renders localized close button label on MobileAccessDialog", async () => {
    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <MobileAccessDialog
            info={{
              enabled: true,
              host: "192.168.1.5",
              httpPort: 8787,
              websocketPort: 8788,
              websocketUrl: "ws://192.168.1.5:8788",
              url: "http://192.168.1.5:8787",
              qrCodeDataUrl: "data:image/png;base64,ZmFrZQ==",
            }}
            onClose={vi.fn()}
            onOpenLocalChat={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument();
  });

  it("localizes PlatformRequestError remote_desktop_only instead of showing raw message", async () => {
    mockGetConfig.mockRejectedValueOnce(new PlatformRequestError("raw server error", 403, "remote_desktop_only"));
    renderPanel();

    const desktopAlert = await screen.findByRole("alert");
    expect(desktopAlert).toHaveTextContent(
      "This remote access management action is only available on the local desktop host.",
    );
  });

  it("localizes bracketed Tauri P2P error codes from Error instances", async () => {
    mockCreateP2pPairingQr.mockRejectedValueOnce(new Error("[PAIR_CODE_EXPIRED] pair code expired"));
    renderPanel();

    await waitFor(() => expect(screen.getByText("Pixel 9")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Generate Pairing QR" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Pairing QR code expired. Refresh the QR code on PC and try again.");
  });

  it("updates and invalidates configQueryKey cache when P2P settings are saved", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData<AppConfig>(configQueryKey, structuredClone(sampleConfig));

    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider language="en">
          <ToastProvider>
            <P2pPairingPanel />
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("Pixel 9")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable P2P Mobile Access" }));

    await waitFor(() => {
      const updated = queryClient.getQueryData<AppConfig>(configQueryKey);
      expect(updated?.system_config.remote_access).toEqual({
        enabled: false,
        device_name: "Home PC",
        bootstrap_url: "",
        custom_relay_enabled: false,
        custom_relay_url: "",
        custom_relay_quic_port: 7842,
      });
    });
    expect(queryClient.getQueryState(configQueryKey)?.isInvalidated).toBe(true);
  });
});
