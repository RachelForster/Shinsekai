import type { HttpTransport } from "../httpTransport";
import type {
  PairedDeviceDto,
  PairingQrRenderDto,
  RemoteAccessConfigDto,
  RemoteDeviceListDto,
  RemotePlatform,
} from "./remoteTypes";

export function createRemoteHttpPlatform(transport: HttpTransport): RemotePlatform {
  const { encodePath, requestJson } = transport;

  return {
    getConfig: () => requestJson<RemoteAccessConfigDto>("/api/remote/config"),
    saveConfig: (patch) =>
      requestJson<RemoteAccessConfigDto>("/api/remote/config", {
        body: JSON.stringify(patch),
        method: "PUT",
      }),
    listDevices: () => requestJson<RemoteDeviceListDto>("/api/remote/devices"),
    revokeDevice: (endpointId) =>
      requestJson<{ device: PairedDeviceDto }>(`/api/remote/devices/${encodePath(endpointId)}/revoke`, {
        body: JSON.stringify({}),
        method: "POST",
      }),
    deleteDevice: (endpointId) =>
      requestJson<{ deleted: boolean }>(`/api/remote/devices/${encodePath(endpointId)}`, {
        method: "DELETE",
      }),
    renderPairingQr: (uri) =>
      requestJson<PairingQrRenderDto>("/api/remote/pairing/qr", {
        body: JSON.stringify({ uri }),
        method: "POST",
      }),
  };
}
