import { normalizePortraitCrop, portraitGeometry } from "../components/Portrait";
import type { PortraitCrop } from "../platform/types";

const AVATAR_DIM = 192;
const MAX_CACHED_SPRITES = 32;
const cache = new Map<string, Promise<string>>();

/**
 * Cuts the character's portrait square (the same crop the relation graph and pickers use) out of a stage
 * sprite as a small WebP data URL for the round Android floating avatar. The native side cannot fetch
 * `blob:` (standalone VFS) or WebView-authenticated bridge URLs, so the WebView prepares it instead.
 */
async function renderAvatar(url: string, crop: Partial<PortraitCrop> | null | undefined): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`sprite fetch failed: ${response.status}`);
  }
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const { left, top, side } = portraitGeometry(
      bitmap.width,
      bitmap.height,
      // Missing fields fall back to the default head crop.
      normalizePortraitCrop(crop as PortraitCrop | null | undefined),
    );
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.max(1, Math.min(AVATAR_DIM, Math.round(side)));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2d canvas unavailable");
    }
    ctx.drawImage(bitmap, left, top, side, side, 0, 0, canvas.width, canvas.height);
    // WebP keeps sprite transparency at a fraction of PNG's size; browsers without it fall back to PNG.
    return canvas.toDataURL("image/webp", 0.85);
  } finally {
    bitmap.close();
  }
}

/** Resolves to a data URL avatar, or to the original http(s) URL as a native-fetch fallback. */
export function buildAndroidFloatingSprite(url: string, crop?: Partial<PortraitCrop> | null): Promise<string> {
  if (!url) {
    return Promise.resolve("");
  }
  const key = `${url}|${crop?.x ?? ""},${crop?.y ?? ""},${crop?.zoom ?? ""}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = renderAvatar(url, crop).catch(() =>
      /^https?:\/\//i.test(url) || url.startsWith("data:image/") ? url : "",
    );
    cache.set(key, pending);
    if (cache.size > MAX_CACHED_SPRITES) {
      cache.delete(cache.keys().next().value as string);
    }
  }
  return pending;
}
