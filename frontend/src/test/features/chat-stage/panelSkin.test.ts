// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { builtinChatThemeManifests } from "../../../shared/theme/builtinChatThemes";
import { resolveChatTheme, type ChatThemeManifest } from "../../../shared/theme/chatTheme";

const panelSkinCss: string = readFileSync("src/features/chat-stage/styles/panel-skin.css", "utf8");
const historyCss: string = readFileSync("src/features/chat-stage/styles/history-dialog.css", "utf8");
const historySelectionCss: string = readFileSync("src/features/chat-stage/styles/history-dialog-selection.css", "utf8");
const themeDecorCss: string = readFileSync("src/features/chat-stage/styles/theme-decor.css", "utf8");

const STAGE_WINDOWS = [
  ".chat-stage-modal",
  ".dialog-stage-controls__chat-settings",
  ".dialog-stage-controls__overflow-menu",
  ".mobile-stage-page",
  ".token-usage-layer",
  ".stage-layer-manager__popover",
  ".plugin-slot__more-menu",
  ".task-card",
  ".stat-layer__item",
];
/** A full page has no corners and casts no shadow. */
const FRAMED_WINDOWS = STAGE_WINDOWS.filter((surface) => surface !== ".mobile-stage-page");
/** What the sheet sets on a window itself, one for each field of the panel's visual block. */
const WINDOW_PROPERTIES = ["background", "color", "border-color", "border-radius", "box-shadow"];

type ThemeVariables = Record<string, string | undefined>;
type PanelTokens = NonNullable<ChatThemeManifest["tokens"]["panel"]>;

function themeManifest(tokens: ChatThemeManifest["tokens"]): ChatThemeManifest {
  return { id: "panel-skin-test", name: { en: "Panel skin" }, schema: 1, tokens };
}

function themeVariables(tokens: ChatThemeManifest["tokens"]): ThemeVariables {
  return resolveChatTheme(themeManifest(tokens), (rel) => rel).style as ThemeVariables;
}

/** Whether a block's query holds for the variables a theme writes. The sheet only asks if one is set. */
function queryHolds(query: string, variables: ThemeVariables): boolean {
  return query.split(" or ").some((part) => {
    const name = /^style\((--[\w-]+)\)$/.exec(part.trim())?.[1];
    if (!name) {
      throw new Error(`unsupported container query: ${query}`);
    }
    // A tier resets a variable it drops to `initial`, which a style query reads as not set.
    return variables[name] !== undefined && variables[name] !== "initial";
  });
}

/** The declarations the sheet gives one of the stage's windows under a theme that writes these variables. */
function windowDeclarations(surface: string, variables: ThemeVariables): string[] {
  const css = panelSkinCss.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const declarations: string[] = [];
  for (const [, query, block] of css.matchAll(/^@container ([^{]+) \{\n([\s\S]*?)\n\}$/gm)) {
    if (!queryHolds(query, variables)) {
      continue;
    }
    for (const [, selector, body] of block.matchAll(/^ {2}(\S[^{]*) \{\n([\s\S]*?)\n {2}\}$/gm)) {
      const windows = /^\.chat-stage\.chat-stage\s+:is\(([^()]*)\)$/.exec(selector)?.[1];
      if (windows?.split(",").some((name) => name.trim() === surface)) {
        declarations.push(...body.split("\n").map((line) => line.trim()));
      }
    }
  }
  return declarations.filter(Boolean);
}

/** The properties of the window itself among those declarations, without the variables it hands down. */
function windowProperties(surface: string, variables: ThemeVariables): string[] {
  return WINDOW_PROPERTIES.filter((property) =>
    windowDeclarations(surface, variables).some((line) => line.startsWith(`${property}:`)),
  );
}

const SINGLE_FIELD_PANELS: { panel: PanelTokens; property: string; variable: string; windows: string[] }[] = [
  { panel: { color: "#ffd9e6" }, property: "color", variable: "--chat-panel-color", windows: STAGE_WINDOWS },
  {
    panel: { borderColor: "#ff78a0" },
    property: "border-color",
    variable: "--chat-panel-border-color",
    windows: STAGE_WINDOWS,
  },
  {
    panel: { borderRadius: "4px" },
    property: "border-radius",
    variable: "--chat-panel-border-radius",
    windows: FRAMED_WINDOWS,
  },
  {
    panel: { boxShadow: "0 2px 8px rgba(0, 0, 0, 0.5)" },
    property: "box-shadow",
    variable: "--chat-panel-box-shadow",
    windows: FRAMED_WINDOWS,
  },
];

describe("panel skin", () => {
  it("covers every window the stage opens", () => {
    for (const surface of STAGE_WINDOWS) {
      expect(panelSkinCss).toContain(`      ${surface},`);
    }
  });

  it("applies nothing to a theme without a panel", () => {
    const variables = themeVariables({ dialog: { color: "#fff" } });
    for (const surface of STAGE_WINDOWS) {
      expect(windowDeclarations(surface, variables), surface).toEqual([]);
    }
  });

  it.each(SINGLE_FIELD_PANELS)(
    "applies a panel that sets only its $property, with no background",
    ({ panel, property, variable, windows }) => {
      const variables = themeVariables({ panel });
      expect(variables[variable]).toBe(Object.values(panel)[0]);
      expect(variables["--chat-panel-background"]).toBeUndefined();
      for (const surface of windows) {
        expect(windowDeclarations(surface, variables), surface).toContainEqual(
          expect.stringMatching(new RegExp(`^${property}: var\\(${variable}[,)]`)),
        );
        // Only that field: the ground stays the stage's own glass, and so does the rest of the frame.
        expect(windowProperties(surface, variables), surface).toEqual([property]);
        expect(windowDeclarations(surface, variables), surface).not.toContain("backdrop-filter: none;");
      }
    },
  );

  it("applies a single field that only a tier sets", () => {
    const resolved = resolveChatTheme(
      themeManifest({ tiers: { phone: { panel: { borderRadius: "2px" } } } }),
      (rel) => rel,
    );
    const base = resolved.style as ThemeVariables;
    const phone = { ...base, ...resolved.tierStyles?.phone } as ThemeVariables;
    expect(phone["--chat-panel-border-radius"]).toBe("2px");
    for (const surface of FRAMED_WINDOWS) {
      expect(windowProperties(surface, base), surface).toEqual([]);
      expect(windowProperties(surface, phone), surface).toEqual(["border-radius"]);
    }
  });

  it("drops a field a tier takes away, and keeps the others", () => {
    const resolved = resolveChatTheme(
      themeManifest({ panel: { borderRadius: "4px", color: "#ffd9e6" }, tiers: { phone: { panel: { color: "" } } } }),
      (rel) => rel,
    );
    const phone = { ...resolved.style, ...resolved.tierStyles?.phone } as ThemeVariables;
    expect(phone["--chat-panel-color"]).toBe("initial");
    expect(windowProperties(".chat-stage-modal", resolved.style as ThemeVariables)).toEqual(["color", "border-radius"]);
    expect(windowProperties(".chat-stage-modal", phone)).toEqual(["border-radius"]);
  });

  it("dresses a window in full once the theme gives it a ground of its own", () => {
    const variables = themeVariables({ panel: { background: "#101018" } });
    for (const surface of FRAMED_WINDOWS) {
      const declarations = windowDeclarations(surface, variables);
      expect(windowProperties(surface, variables), surface).toEqual(WINDOW_PROPERTIES);
      // The frosted glass goes, and what the theme leaves out takes the defaults made for its own ground.
      expect(declarations, surface).toContain("background: var(--chat-panel-background);");
      expect(declarations, surface).toContain("backdrop-filter: none;");
      expect(declarations, surface).toContain("color: var(--chat-panel-color, #f7f1f0);");
      expect(declarations, surface).toContain("border-color: var(--chat-panel-border-color, var(--stage-line));");
      expect(declarations, surface).toContain("border-radius: var(--chat-panel-border-radius, 14px);");
      expect(declarations, surface).toContain(
        "box-shadow: var(--chat-panel-box-shadow, 0 16px 40px rgba(0, 0, 0, 0.4));",
      );
    }
    expect(windowProperties(".mobile-stage-page", variables)).toEqual(["background", "color", "border-color"]);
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
