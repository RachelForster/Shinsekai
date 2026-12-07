// @ts-ignore -- Vitest runs in Node/jsdom; Node types may not be visible to app tsconfig.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { API_SETTINGS_SECTIONS } from "../../../features/api-settings/apiSections";
import type { ApiSettingsPageContext } from "../../../features/api-settings/apiSettingsContext";
import { BACKGROUND_MANAGER_SECTIONS } from "../../../features/background-manager/backgroundSections";
import type { BackgroundPageContext } from "../../../features/background-manager/backgroundContext";
import { CHARACTER_EDITOR_SECTIONS } from "../../../features/character-editor/characterSections";
import type { CharacterPageContext } from "../../../features/character-editor/characterContext";
import { SYSTEM_SETTINGS_SECTIONS } from "../../../features/system-settings/systemSections";
import type { SystemSettingsPageContext } from "../../../features/system-settings/systemSettingsContext";
import { resolveVisibleSections } from "../../../shared/ui/PageSectionHost";

describe("desktop-only section visibility on mobile embedded Python", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("hides desktop-only API, character, background, and system sections on pure mobile", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F127.0.0.1%3A41261#/");

    const apiIds = resolveVisibleSections(API_SETTINGS_SECTIONS, {} as ApiSettingsPageContext).map((s) => s.id);
    expect(apiIds).toEqual(["api-language", "api-llm", "api-tts", "api-perception", "api-links"]);
    expect(apiIds).not.toContain("api-asr");
    expect(apiIds).not.toContain("api-memory");
    expect(apiIds).not.toContain("api-t2i");

    const charIds = resolveVisibleSections(CHARACTER_EDITOR_SECTIONS, {
      draft: { avatar_type: "static" },
    } as CharacterPageContext).map((s) => s.id);
    expect(charIds).not.toContain("character-voice");
    expect(charIds).not.toContain("character-memory");
    expect(charIds).toContain("character-basic");
    expect(charIds).toContain("character-sprites");

    const bgIds = resolveVisibleSections(BACKGROUND_MANAGER_SECTIONS, {} as BackgroundPageContext).map((s) => s.id);
    expect(bgIds).toEqual(["background-info", "background-images", "background-bgm"]);

    const sysIds = resolveVisibleSections(SYSTEM_SETTINGS_SECTIONS, {
      showCrossPlatformCard: true,
    } as SystemSettingsPageContext).map((s) => s.id);
    expect(sysIds).not.toContain("system-mirrors");
    expect(sysIds).not.toContain("system-network-proxy");
    expect(sysIds).toContain("system-chat-theme");
  });

  it("keeps those sections visible in desktop target", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "desktop");

    const apiIds = resolveVisibleSections(API_SETTINGS_SECTIONS, {} as ApiSettingsPageContext).map((s) => s.id);
    expect(apiIds).toContain("api-tts");
    expect(apiIds).toContain("api-memory");
    expect(apiIds).toContain("api-asr");

    const charIds = resolveVisibleSections(CHARACTER_EDITOR_SECTIONS, {
      draft: { avatar_type: "static" },
    } as CharacterPageContext).map((s) => s.id);
    expect(charIds).toContain("character-voice");
    expect(charIds).toContain("character-memory");

    const bgIds = resolveVisibleSections(BACKGROUND_MANAGER_SECTIONS, {} as BackgroundPageContext).map((s) => s.id);
    expect(bgIds).toContain("background-knowledge");

    const sysIds = resolveVisibleSections(SYSTEM_SETTINGS_SECTIONS, {
      showCrossPlatformCard: false,
    } as SystemSettingsPageContext).map((s) => s.id);
    expect(sysIds).toContain("system-mirrors");
    expect(sysIds).toContain("system-network-proxy");
  });

  it("keeps #api-tts and #api-perception unhidden in mobile-shell-adapt.css standalone rule while hiding desktop-only panels", () => {
    const mobileShellCss = readFileSync("src/app/shell/mobile-shell-adapt.css", "utf8");
    const standaloneRule = mobileShellCss.match(/\.app-shell\[data-standalone="true"\]\s*:is\(([\s\S]*?)\)/)?.[1];
    expect(standaloneRule).toBeTruthy();
    expect(standaloneRule).not.toContain("#api-tts");
    expect(standaloneRule).not.toContain("#api-perception");
    for (const selector of [
      "#api-vision",
      "#api-memory",
      "#api-knowledge",
      "#api-t2i",
      "#api-asr",
      "#character-voice",
      "#character-memory",
      "#background-knowledge",
      "#system-network-proxy",
      "#system-mirrors",
    ]) {
      expect(standaloneRule).toContain(selector);
    }
  });
});
