// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { builtinChatThemeManifests } from "../../../shared/theme/builtinChatThemes";

const panelSkinCss: string = readFileSync("src/features/chat-stage/styles/panel-skin.css", "utf8");
const historyCss: string = readFileSync("src/features/chat-stage/styles/history-dialog.css", "utf8");
const historySelectionCss: string = readFileSync("src/features/chat-stage/styles/history-dialog-selection.css", "utf8");
const themeDecorCss: string = readFileSync("src/features/chat-stage/styles/theme-decor.css", "utf8");

describe("panel skin", () => {
  it("covers every window the stage opens", () => {
    for (const surface of [
      ".chat-stage-modal",
      ".dialog-stage-controls__chat-settings",
      ".dialog-stage-controls__overflow-menu",
      ".mobile-stage-page",
      ".token-usage-layer",
      ".stage-layer-manager__popover",
      ".plugin-slot__more-menu",
      ".task-card",
      ".stat-layer__item",
    ]) {
      expect(panelSkinCss).toContain(`      ${surface},`);
    }
  });

  it("gives every bundled theme with a see-through toolbar a panel of its own", () => {
    const seeThrough = Object.values(builtinChatThemeManifests).filter((manifest) =>
      /,\s*0\)$/.test(manifest.tokens.toolbar?.background ?? ""),
    );
    expect(seeThrough.length).toBeGreaterThan(0);
    for (const manifest of seeThrough) {
      expect(manifest.tokens.panel?.background, manifest.id).toBeTruthy();
      expect(manifest.tokens.panel?.controlRadius, manifest.id).toBeTruthy();
    }
  });

  it("never mixes the toolbar's background into a window's ground: it may be a gradient", () => {
    const gradients = Object.values(builtinChatThemeManifests).filter((manifest) =>
      manifest.tokens.toolbar?.background?.includes("gradient("),
    );
    expect(gradients.length).toBeGreaterThan(0);
    for (const [path, selector] of [
      ["styles/controls.css", ".dialog-stage-controls__chat-settings"],
      ["styles/controls.css", ".dialog-stage-controls__chat-setting .switch__track"],
      ["styles/controls.css", ".dialog-stage-controls__chat-setting .switch__input:checked + .switch__track"],
      ["styles/controls-overflow-menu.css", ".dialog-stage-controls__overflow-menu"],
      ["styles/media-layers.css", ".chat-stage__cg-controls"],
      ["styles/history-dialog-selection.css", ".chat-history-selection"],
      ["layers/StageLayerHost.css", ".stage-layer-manager__popover"],
      ["../../shared/plugin/PluginSlot.css", '.plugin-slot__more-menu[data-surface="chat-toolbar"]'],
    ]) {
      const css: string = readFileSync(`src/features/chat-stage/${path}`, "utf8").replace(/\r\n/g, "\n");
      const rule = css.slice(css.indexOf(`\n${selector} {`)).split("\n}")[0];
      expect(rule, selector).toContain("background:");
      expect(rule, selector).not.toMatch(
        /color-mix\((?:[^()]|\([^()]*\))*var\(--(chat-toolbar-background|chat-dialog-actions-background|history-panel)/,
      );
    }
  });

  it("marks what is checked in the history with the theme's accent, not with the name's colour", () => {
    expect(historyCss).toMatch(
      /--history-accent: color-mix\(in oklch, var\(--stage-accent[^;]*var\(--history-text\)\);/,
    );
    expect(historyCss).not.toMatch(/--history-accent: var\(--chat-name/);
    expect(historySelectionCss).not.toContain("color: var(--history-panel);");
    expect(historySelectionCss.match(/ {2}color: var\(--history-on-accent\);/g)).toHaveLength(2);
  });

  it("keeps the caption row above the band the input bar paints", () => {
    expect(themeDecorCss).toMatch(/data-stage-layer-id="builtin:dialog-toolbar"\] \{\s*z-index: 760 !important;/);
  });
});
