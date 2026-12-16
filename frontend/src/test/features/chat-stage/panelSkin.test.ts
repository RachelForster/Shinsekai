// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { builtinChatThemeManifests } from "../../../shared/theme/builtinChatThemes";

const panelSkinCss: string = readFileSync("src/features/chat-stage/styles/panel-skin.css", "utf8");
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

  it("keeps the caption row above the band the input bar paints", () => {
    expect(themeDecorCss).toMatch(/data-stage-layer-id="builtin:dialog-toolbar"\] \{\s*z-index: 760 !important;/);
  });
});
