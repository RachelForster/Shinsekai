import { withPreviewFallback } from "./previewFallback";
import type { PairedDeviceDto, RemoteAccessConfigDto, RemotePlatform } from "./remoteTypes";

const DEFAULT_PREVIEW_RELAY_URL = "https://www.dreemurr.com.cn/shinsekai/service/";

export function createRemotePreviewPlatform(): RemotePlatform {
  let config: RemoteAccessConfigDto = {
    enabled: false,
    deviceName: "Shinsekai Preview PC",
    bootstrapUrl: "",
    customRelayEnabled: false,
    customRelayUrl: "",
    customRelayQuicPort: 7842,
    defaultRelayUrl: DEFAULT_PREVIEW_RELAY_URL,
    defaultRelayQuicPort: 7842,
  };
  let devices: PairedDeviceDto[] = [];

  return withPreviewFallback<RemotePlatform>("remote", {
    getConfig: async () => ({ ...config }),
    saveConfig: async (patch) => {
      config = { ...config, ...patch };
      return { ...config };
    },
    listDevices: async () => ({
      devices: devices.map((item) => ({ ...item })),
      activeEndpointIds: devices.filter((item) => !item.revoked).map((item) => item.endpointId),
    }),
    revokeDevice: async (endpointId) => {
      const idx = devices.findIndex((item) => item.endpointId === endpointId);
      if (idx < 0) {
        throw new Error(`Paired device not found: ${endpointId}`);
      }
      const next = { ...devices[idx], revoked: true };
      devices = devices.map((item, i) => (i === idx ? next : item));
      return { device: next };
    },
    deleteDevice: async (endpointId) => {
      const before = devices.length;
      devices = devices.filter((item) => item.endpointId !== endpointId);
      return { deleted: devices.length < before };
    },
    renderPairingQr: async (uri) => ({
      uri,
      qrCodeDataUrl: "",
    }),
  });
}
