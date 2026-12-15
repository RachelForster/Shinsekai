import type { ScreenShareSurface } from "../../../shared/platform/types";

export interface ScreenShareDescription {
  shareSurface: ScreenShareSurface;
  shareWindowHandle?: number;
}

const SURFACES: ReadonlySet<string> = new Set(["monitor", "window", "browser"]);
// Chromium names desktop capture tracks after their media id, e.g. `window:132112:0`.
const WINDOW_LABEL = /^window:(\d{1,19}):/;

/**
 * Describe what the user shared so the backend can tell whether the focused window is part of it.
 * Anything the browser does not report stays `unknown`, which keeps local cursor reading off.
 */
export function describeShareSurface(track: MediaStreamTrack | undefined): ScreenShareDescription {
  let surface: ScreenShareSurface = "unknown";
  try {
    const reported = String((track?.getSettings?.() as { displaySurface?: unknown } | undefined)?.displaySurface ?? "");
    if (SURFACES.has(reported)) surface = reported as ScreenShareSurface;
  } catch {
    surface = "unknown";
  }
  if (surface !== "window") return { shareSurface: surface };
  const match = WINDOW_LABEL.exec(String(track?.label ?? ""));
  const handle = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(handle) && handle > 0
    ? { shareSurface: surface, shareWindowHandle: handle }
    : { shareSurface: surface };
}
