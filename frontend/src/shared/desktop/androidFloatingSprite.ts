const MAX_SPRITE_DIM = 256;
const MAX_CACHED_SPRITES = 32;
const cache = new Map<string, Promise<string>>();

/**
 * Downscales a stage sprite into a small WebP data URL for the Android floating overlay.
 * The native side cannot fetch `blob:` (standalone VFS) or WebView-authenticated bridge URLs,
 * so the WebView, which already has access to them, prepares the thumbnail instead.
 */
async function renderThumbnail(url: string): Promise<string> {
  if (url.startsWith("data:image/")) {
    return url;
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`sprite fetch failed: ${response.status}`);
  }
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const scale = Math.min(1, MAX_SPRITE_DIM / Math.max(bitmap.width, bitmap.height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2d canvas unavailable");
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // WebP keeps sprite transparency at a fraction of PNG's size; browsers without it fall back to PNG.
    return canvas.toDataURL("image/webp", 0.85);
  } finally {
    bitmap.close();
  }
}

/** Resolves to a data URL thumbnail, or to the original http(s) URL as a native-fetch fallback. */
export function buildAndroidFloatingSprite(url: string): Promise<string> {
  if (!url) {
    return Promise.resolve("");
  }
  let pending = cache.get(url);
  if (!pending) {
    pending = renderThumbnail(url).catch(() => (/^https?:\/\//i.test(url) ? url : ""));
    cache.set(url, pending);
    if (cache.size > MAX_CACHED_SPRITES) {
      cache.delete(cache.keys().next().value as string);
    }
  }
  return pending;
}
