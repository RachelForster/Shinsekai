// Last-known chat theme of a remote PC, so a mobile client keeps its custom look while the P2P link is down.

import { resolveEffectiveRemoteBridge } from "../../../shared/platform/platform";
import { getRemoteBridgeConfig, isRemotePcActive } from "../../../shared/platform/runtimeTarget";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

const STORAGE_KEY = "shinsekai.chatTheme.p2pCachedManifest.v2";

interface CachedRemoteTheme {
  /** Which PC the manifest came from, so one PC's theme is never shown for another. */
  remoteId: string;
  manifest: ChatThemeManifest;
}

/**
 * Where theme reads are answered right now:
 * - `local`: no remote PC configured (embedded bridge or desktop);
 * - `remote`: a live remote bridge, identified by `bridgeKey`;
 * - `remote-offline`: a remote PC is configured but no bridge is live, so reads fall through to
 *   the embedded local bridge and must not be trusted as the PC's theme.
 */
export type ThemeSource =
  | { kind: "local" }
  | { kind: "remote"; bridgeKey: string; remoteId: string }
  | { kind: "remote-offline"; remoteId: string };

function remoteIdentity(): string {
  const config = getRemoteBridgeConfig();
  return (config.transportType === "iroh" ? config.pcEndpointId : config.url)?.trim() ?? "";
}

export function currentThemeSource(): ThemeSource {
  if (!isRemotePcActive()) {
    return { kind: "local" };
  }
  const remoteId = remoteIdentity();
  const bridge = resolveEffectiveRemoteBridge();
  return bridge?.apiBase
    ? { kind: "remote", bridgeKey: bridge.apiBase, remoteId }
    : { kind: "remote-offline", remoteId };
}

/** True when `source` still describes the bridge that is live now (no switch or drop happened in between). */
export function isSameThemeSource(source: ThemeSource, current: ThemeSource = currentThemeSource()): boolean {
  if (source.kind !== current.kind) {
    return false;
  }
  if (source.kind === "remote" && current.kind === "remote") {
    return source.bridgeKey === current.bridgeKey && source.remoteId === current.remoteId;
  }
  return source.kind === "local" || (current.kind === "remote-offline" && source.remoteId === current.remoteId);
}

export function isValidThemeManifest(candidate: unknown): candidate is ChatThemeManifest {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.id === "string" && obj.id.trim().length > 0 && Boolean(obj.tokens && typeof obj.tokens === "object")
  );
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Records a manifest only when it was confirmed by a live remote bridge. */
export function cacheRemoteThemeManifest(source: ThemeSource, manifest: ChatThemeManifest): void {
  if (source.kind !== "remote" || !source.remoteId) {
    return;
  }
  try {
    const entry: CachedRemoteTheme = { remoteId: source.remoteId, manifest };
    storage()?.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore quota or storage restriction errors on mobile webviews.
  }
}

export function readCachedRemoteThemeManifest(source: ThemeSource): ChatThemeManifest | null {
  if (source.kind === "local" || !source.remoteId) {
    return null;
  }
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<CachedRemoteTheme> | null;
    return parsed?.remoteId === source.remoteId && isValidThemeManifest(parsed.manifest) ? parsed.manifest : null;
  } catch {
    return null;
  }
}

/** Drops the cached manifest when the theme it holds was deleted. */
export function forgetCachedRemoteTheme(themeId: string): void {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<CachedRemoteTheme> | null) : null;
    if (parsed?.manifest?.id === themeId) {
      storage()?.removeItem(STORAGE_KEY);
    }
  } catch {
    try {
      storage()?.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable: nothing cached to forget.
    }
  }
}
