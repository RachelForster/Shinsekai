export type P2pMobileRawState =
  | "idle"
  | "connecting"
  | "authenticating"
  | "connected"
  | "disconnected"
  | "auth_revoked";

export type P2pPathType = "direct" | "relay" | "unknown";

export interface P2pHostStatus {
  running: boolean;
  endpointId: string | null;
  relayUrl: string | null;
  relaySource: string | null;
  connectedPeers: number;
  allowedDeviceCount: number;
  pcName: string;
}

export interface P2pPairingQrInfo {
  uri: string;
  pairCode: string;
  endpointId: string;
  relayUrl: string;
  expiresAt: number;
  lanHint: string | null;
  pcName: string;
}

export interface P2pMobileConnectionStatus {
  state: P2pMobileRawState;
  pathType: P2pPathType;
  rttMs: number | null;
  localBaseUrl: string | null;
  localToken: string | null;
  pcEndpointId: string | null;
  pcName: string | null;
  relayUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface P2pCommandError {
  errorCode?: string;
  errorParams?: Record<string, string | number>;
  message: string;
}

export interface P2pRelayOverrideParams {
  customRelayEnabled?: boolean;
  customRelayUrl?: string;
  customRelayQuicPort?: number;
  bootstrapUrl?: string;
}

export const P2P_MOBILE_STATE_EVENT = "p2p:mobile-state";

export function isTauriP2pAvailable(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return Boolean(
    window.__TAURI_INTERNALS__ ||
    window.location.protocol === "shinsekai:" ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost",
  );
}

function extractErrorParams(value: unknown): Record<string, string | number> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const params: Record<string, string | number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string" || typeof entry === "number") {
      params[key] = entry;
    }
  }
  return Object.keys(params).length > 0 ? params : undefined;
}

export function parseP2pCommandError(error: unknown): P2pCommandError {
  if (typeof error === "string") {
    const trimmed = error.trim();
    const match = trimmed.match(/^\[([A-Za-z0-9_.-]+)\]\s*(.*)$/);
    if (match) {
      return {
        errorCode: match[1],
        message: match[2] || trimmed,
      };
    }
    return { message: trimmed };
  }
  if (error instanceof Error) {
    const record = error as unknown as Record<string, unknown>;
    const ownCode =
      typeof record.errorCode === "string" && record.errorCode.trim() ? record.errorCode.trim() : undefined;
    const errorParams = extractErrorParams(record.errorParams);
    const fromMessage = parseP2pCommandError(error.message);
    return {
      errorCode: ownCode ?? fromMessage.errorCode,
      ...(errorParams ? { errorParams } : {}),
      message: fromMessage.message || error.message,
    };
  }
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const ownCode =
      typeof record.errorCode === "string" && record.errorCode.trim() ? record.errorCode.trim() : undefined;
    const errorParams = extractErrorParams(record.errorParams);
    if (typeof record.message === "string" && record.message.trim()) {
      const fromMessage = ownCode ? { message: record.message.trim() } : parseP2pCommandError(record.message);
      return {
        errorCode: ownCode ?? fromMessage.errorCode,
        ...(errorParams ? { errorParams } : {}),
        message: fromMessage.message,
      };
    }
    return {
      errorCode: ownCode,
      ...(errorParams ? { errorParams } : {}),
      message: JSON.stringify(record),
    };
  }
  return { message: String(error ?? "Unknown P2P error") };
}

async function invokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export function startP2pHost(): Promise<P2pHostStatus> {
  return invokeTauri<P2pHostStatus>("p2p_host_start");
}

export function stopP2pHost(): Promise<P2pHostStatus> {
  return invokeTauri<P2pHostStatus>("p2p_host_stop");
}

export function getP2pHostStatus(): Promise<P2pHostStatus> {
  return invokeTauri<P2pHostStatus>("p2p_host_status");
}

export function createP2pPairingQr(ttlSeconds?: number): Promise<P2pPairingQrInfo> {
  return invokeTauri<P2pPairingQrInfo>("p2p_host_create_pairing_qr", {
    ttlSeconds: ttlSeconds ?? null,
  });
}

export function revokeP2pDevice(endpointId: string): Promise<void> {
  return invokeTauri<void>("p2p_host_revoke_device", { endpointId });
}

export function syncP2pHostConfig(): Promise<P2pHostStatus> {
  return invokeTauri<P2pHostStatus>("p2p_host_sync_config");
}

export function pairP2pMobile(
  params: {
    uri: string;
    deviceName: string;
  } & P2pRelayOverrideParams,
): Promise<P2pMobileConnectionStatus> {
  return invokeTauri<P2pMobileConnectionStatus>("p2p_mobile_pair", {
    uri: params.uri,
    deviceName: params.deviceName,
    customRelayEnabled: params.customRelayEnabled ?? null,
    customRelayUrl: params.customRelayUrl ?? null,
    customRelayQuicPort: params.customRelayQuicPort ?? null,
    bootstrapUrl: params.bootstrapUrl ?? null,
  });
}

export function connectP2pMobile(
  params: {
    pcEndpointId: string;
    relayUrl: string;
    deviceName: string;
  } & P2pRelayOverrideParams,
): Promise<P2pMobileConnectionStatus> {
  return invokeTauri<P2pMobileConnectionStatus>("p2p_mobile_connect", {
    pcEndpointId: params.pcEndpointId,
    relayUrl: params.relayUrl,
    deviceName: params.deviceName,
    customRelayEnabled: params.customRelayEnabled ?? null,
    customRelayUrl: params.customRelayUrl ?? null,
    customRelayQuicPort: params.customRelayQuicPort ?? null,
    bootstrapUrl: params.bootstrapUrl ?? null,
  });
}

export function disconnectP2pMobile(): Promise<P2pMobileConnectionStatus> {
  return invokeTauri<P2pMobileConnectionStatus>("p2p_mobile_disconnect");
}

export function getP2pMobileStatus(): Promise<P2pMobileConnectionStatus> {
  return invokeTauri<P2pMobileConnectionStatus>("p2p_mobile_status");
}

export function getP2pMobileIdentity(): Promise<string> {
  return invokeTauri<string>("p2p_mobile_identity");
}

export async function subscribeP2pMobileState(
  listener: (status: P2pMobileConnectionStatus) => void,
): Promise<() => void> {
  if (!isTauriP2pAvailable()) {
    return () => {};
  }
  const { listen } = await import("@tauri-apps/api/event");
  return listen<P2pMobileConnectionStatus>(P2P_MOBILE_STATE_EVENT, (event) => {
    listener(event.payload);
  });
}

export async function scanNativeQrCode(): Promise<string | null> {
  if (!isTauriP2pAvailable()) {
    return null;
  }
  const scanner = await import("@tauri-apps/plugin-barcode-scanner");
  let permission = await scanner.checkPermissions();
  if (permission !== "granted") {
    permission = await scanner.requestPermissions();
  }
  if (permission !== "granted") {
    throw new Error("[CAMERA_PERMISSION_DENIED] Camera permission denied");
  }
  const result = await scanner.scan({
    windowed: false,
    formats: [scanner.Format.QRCode],
  });
  return result?.content?.trim() || null;
}
