// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { builtinChatThemeManifests } from "../../../shared/theme/builtinChatThemes";

const historyCss: string = readFileSync("src/features/chat-stage/styles/history-dialog.css", "utf8");
const modalShellCss: string = readFileSync("src/features/chat-stage/styles/modal-shell.css", "utf8");
const historySelectionCss: string = readFileSync("src/features/chat-stage/styles/history-dialog-selection.css", "utf8");

describe("stage window colours", () => {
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

  it("gives a switch that is off the stage's colours, not the app's white input", () => {
    const shell = modalShellCss.replace(/\r\n/g, "\n").split("\n.chat-stage-modal {")[1].split("\n}")[0];
    for (const token of ["--color-bg-input", "--color-border-hover"]) {
      expect(shell).toContain(`${token}: color-mix(in oklch, var(--chat-stage-modal-color)`);
    }
  });
});
