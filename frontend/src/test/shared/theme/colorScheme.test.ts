// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyThemeColor, DEFAULT_THEME_COLOR, DUSK_THEME_COLOR } from "../../../shared/theme/appTheme";
import {
  applyColorScheme,
  readColorScheme,
  readColorSchemeChoice,
  restoreColorScheme,
  startColorScheme,
  subscribeColorScheme,
} from "../../../shared/theme/colorScheme";

const root = document.documentElement;
const STORAGE_KEY = "shinsekai-color-scheme";

function reset() {
  applyColorScheme("system");
  applyThemeColor(DEFAULT_THEME_COLOR);
  localStorage.clear();
  root.removeAttribute("style");
}

function systemIs(scheme: "light" | "dark") {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query === `(prefers-color-scheme: ${scheme})` }) as MediaQueryList,
  );
}

describe("colour scheme", () => {
  beforeEach(reset);
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    reset();
  });

  it("puts the saved choice back after a restart", () => {
    applyColorScheme("dark");
    root.removeAttribute("data-color-scheme");

    restoreColorScheme();

    expect(root).toHaveAttribute("data-color-scheme", "dark");
    expect(readColorScheme()).toBe("dark");
  });

  it.each(["light", "dark"] as const)(
    "keeps following a %s system when nothing was chosen, and is never dusk",
    (scheme) => {
      systemIs(scheme);
      restoreColorScheme();

      expect(root).not.toHaveAttribute("data-color-scheme");
      expect(root).not.toHaveAttribute("data-color-palette");
      expect(localStorage).toHaveLength(0);
      expect(readColorSchemeChoice()).toBe("system");
      expect(readColorScheme()).toBe(scheme);
    },
  );

  it("takes a saved value it does not know for no choice", () => {
    systemIs("light");
    localStorage.setItem(STORAGE_KEY, "sepia");
    expect(readColorSchemeChoice()).toBe("system");
  });

  it("puts dusk on as a palette over dark, and takes it off again", () => {
    applyColorScheme("dusk");
    expect(root).toHaveAttribute("data-color-scheme", "dark");
    expect(root).toHaveAttribute("data-color-palette", "dusk");
    expect(readColorScheme()).toBe("dusk");

    applyColorScheme("light");
    expect(root).toHaveAttribute("data-color-scheme", "light");
    expect(root).not.toHaveAttribute("data-color-palette");
  });

  it("gives dusk an accent of its own unless the user picked a colour", () => {
    const accent = () => root.style.getPropertyValue("--theme-accent");
    applyColorScheme("dusk");
    expect(accent()).toBe(DUSK_THEME_COLOR);
    applyColorScheme("dark");
    expect(accent()).toBe(DEFAULT_THEME_COLOR);

    applyThemeColor("#336699");
    applyColorScheme("dusk");
    expect(accent()).toBe("#336699");
  });

  it.each([
    [0, "dark"],
    [5, "dark"],
    [6, "light"],
    [16, "light"],
    [17, "dusk"],
    [20, "dusk"],
    [21, "dark"],
    [23, "dark"],
  ] as const)("by the clock, at %i:59 it is %s", (hour, scheme) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, hour, 59) });
    applyColorScheme("clock");
    expect(readColorSchemeChoice()).toBe("clock");
    expect(readColorScheme()).toBe(scheme);
  });

  // The page has a small script of its own, because the app's starts only after the first frame.
  it.each([
    [null, 12],
    ["sepia", 12],
    ["light", 12],
    ["dusk", 12],
    ["dark", 12],
    ...Array.from({ length: 24 }, (_, hour) => ["clock", hour] as const),
  ] as const)("shows a saved %s at %i o'clock the same way in the first frame", (choice, hour) => {
    const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
    const [script] = page.head.querySelectorAll("script");
    const marks = () => [root.getAttribute("data-color-scheme"), root.getAttribute("data-color-palette")];
    vi.useFakeTimers({ now: new Date(2026, 11, 25, hour) });
    if (choice) localStorage.setItem(STORAGE_KEY, choice);

    new Function(script.text)();
    const first = marks();
    restoreColorScheme();
    expect(first).toEqual(marks());
  });

  it("changes by itself through the day and into the next, and stops when a scheme is picked", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 16, 30) });
    const heard = vi.fn();
    const unsubscribe = subscribeColorScheme(heard);
    applyColorScheme("clock");
    expect(root).toHaveAttribute("data-color-scheme", "light");

    vi.advanceTimersByTime(30 * 60_000);
    expect(root).toHaveAttribute("data-color-palette", "dusk");
    vi.advanceTimersByTime(4 * 3_600_000);
    expect(root).toHaveAttribute("data-color-scheme", "dark");
    expect(root).not.toHaveAttribute("data-color-palette");
    vi.advanceTimersByTime(9 * 3_600_000);
    expect(root).toHaveAttribute("data-color-scheme", "light");
    expect(heard).toHaveBeenCalledTimes(4);

    applyColorScheme("dark");
    heard.mockClear();
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(root).toHaveAttribute("data-color-scheme", "dark");
    expect(heard).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("follows a choice made in another window, and the clock after the device slept", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 16, 30) });
    startColorScheme();

    localStorage.setItem(STORAGE_KEY, "clock");
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: "clock" }));
    expect(root).toHaveAttribute("data-color-scheme", "light");

    vi.setSystemTime(new Date(2026, 11, 25, 18, 0));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root).toHaveAttribute("data-color-palette", "dusk");
  });
});
