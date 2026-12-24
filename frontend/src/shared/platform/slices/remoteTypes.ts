export interface RemoteAccessConfigDto {
  enabled: boolean;
  deviceName: string;
  bootstrapUrl: string;
  customRelayEnabled: boolean;
  customRelayUrl: string;
  customRelayQuicPort: number;
  defaultRelayUrl: string;
  defaultRelayQuicPort: number;
  lanHint?: string;
}

export type RemoteAccessConfigPatch = Partial<
  Pick<
    RemoteAccessConfigDto,
    "enabled" | "deviceName" | "bootstrapUrl" | "customRelayEnabled" | "customRelayUrl" | "customRelayQuicPort"
  >
>;

export interface PairedDeviceDto {
  endpointId: string;
  deviceName: string;
  pairedAt: number;
  lastSeenAt: number;
  revoked: boolean;
}

export interface RemoteDeviceListDto {
  devices: PairedDeviceDto[];
  activeEndpointIds: string[];
}

export interface PairingQrRenderDto {
  uri: string;
  qrCodeDataUrl: string;
}

export interface RemotePlatform {
  getConfig: () => Promise<RemoteAccessConfigDto>;
  saveConfig: (patch: RemoteAccessConfigPatch) => Promise<RemoteAccessConfigDto>;
  listDevices: () => Promise<RemoteDeviceListDto>;
  revokeDevice: (endpointId: string) => Promise<{ device: PairedDeviceDto }>;
  deleteDevice: (endpointId: string) => Promise<{ deleted: boolean }>;
  renderPairingQr: (uri: string) => Promise<PairingQrRenderDto>;
}
