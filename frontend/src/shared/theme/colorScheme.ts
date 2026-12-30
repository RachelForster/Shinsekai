import { setAndroidSystemBarsDark } from "../desktop/androidNativeBridge";
import { paintThemeColor } from "./appTheme";

/** What the app can look like. Dusk is the dark scheme on indigo instead of graphite (theme/dusk.css). */
export const COLOR_SCHEMES = ["light", "dusk", "dark"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** What can be picked: one of them for good, or the device's setting or the time of day choosing for the user. */
export type ColorSchemeChoice = ColorScheme | "system" | "clock";

/** index.html reads this key and the hours below too, for the first frame. */
const COLOR_SCHEME_STORAGE_KEY = "shinsekai-color-scheme";

/** By the clock: from this hour on, that scheme. Before the first of them it is still the last one's night. */
const CLOCK_SCHEMES: ReadonlyArray<{ from: number; scheme: ColorScheme }> = [
  { from: 6, scheme: "light" },
  { from: 17, scheme: "dusk" },
  { from: 21, scheme: "dark" },
];

const listeners = new Set<() => void>();
let clockTimer: number | undefined;

function schemeAt(now: Date): ColorScheme {
  const current = CLOCK_SCHEMES.filter(({ from }) => from <= now.getHours()).at(-1);
  return (current ?? CLOCK_SCHEMES[CLOCK_SCHEMES.length - 1]).scheme;
}

function msUntilNextScheme(now: Date): number {
  const next = CLOCK_SCHEMES.find(({ from }) => from > now.getHours());
  const at = new Date(now);
  at.setDate(at.getDate() + (next ? 0 : 1));
  at.setHours((next ?? CLOCK_SCHEMES[0]).from, 0, 0, 0);
  return Math.max(1000, at.getTime() - now.getTime());
}

function systemPrefersDark(): boolean {
  return Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches);
}

/** The user's saved choice; until there is one, the device's setting decides. */
export function readColorSchemeChoice(): ColorSchemeChoice {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
  } catch {
    // Without storage there is no saved choice.
  }
  return stored === "clock" || COLOR_SCHEMES.some((scheme) => scheme === stored)
    ? (stored as ColorSchemeChoice)
    : "system";
}

/** The scheme that choice comes to right now. */
export function readColorScheme(): ColorScheme {
  const choice = readColorSchemeChoice();
  if (choice === "system") return systemPrefersDark() ? "dark" : "light";
  return choice === "clock" ? schemeAt(new Date()) : choice;
}

function setRootAttribute(name: string, value: string | null) {
  const root = document.documentElement;
  if (root.getAttribute(name) === value) return;
  if (value === null) root.removeAttribute(name);
  else root.setAttribute(name, value);
}

/**
 * Puts the saved choice on the page, and keeps the clock's next change coming. The page and its plugins only
 * ever hear "light" or "dark"; dusk is a palette on top of dark. Without a choice the page follows the system.
 */
export function restoreColorScheme() {
  const choice = readColorSchemeChoice();
  const scheme = readColorScheme();
  setRootAttribute("data-color-palette", scheme === "dusk" ? "dusk" : null);
  setRootAttribute("data-color-scheme", choice === "system" ? null : scheme === "light" ? "light" : "dark");
  paintThemeColor();
  setAndroidSystemBarsDark(scheme !== "light");

  window.clearTimeout(clockTimer);
  if (choice === "clock") {
    clockTimer = window.setTimeout(restoreColorScheme, msUntilNextScheme(new Date()));
  }
  listeners.forEach((listener) => listener());
}

export function applyColorScheme(choice: ColorSchemeChoice) {
  if (choice === "system") localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
  else localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, choice);
  restoreColorScheme();
}

/** Tells when the choice or the scheme may have changed. */
export function subscribeColorScheme(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Once per window, before the first render: the saved choice, and whatever can change it from outside. */
export function startColorScheme() {
  restoreColorScheme();
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", restoreColorScheme);
  // Another window of the app made a choice.
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === COLOR_SCHEME_STORAGE_KEY) restoreColorScheme();
  });
  // Timers stand still while a phone sleeps.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") restoreColorScheme();
  });
}
