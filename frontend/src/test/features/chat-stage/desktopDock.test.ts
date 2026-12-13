// @ts-ignore
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stageCss = readFileSync("src/features/chat-stage/chat-stage.css", "utf8");
const dockCss = readFileSync("src/features/chat-stage/styles/desktop-dock.css", "utf8");

describe("desktop dock alignment styles", () => {
  it("is loaded by the chat stage", () => {
    expect(stageCss).toContain('@import "./styles/desktop-dock.css";');
  });

  it("only applies where the page turns the desktop dock on", () => {
    // The page sets data-desktop-dock from 761px, and always in the standalone desktop window.
    const rules = dockCss.replace(/\/\*[\s\S]*?\*\//g, "").match(/^[^\s@}][^{]*\{/gm) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule).toContain('[data-desktop-dock="true"]');
    }
  });

  it("gives the dialog, toolbar, input and top tools one shared width and right edge", () => {
    expect(dockCss).toContain("--chat-dock-width: min(");
    expect(dockCss).toMatch(/\.dialog-stack \{\s*width: calc\(var\(--chat-dock-width\)/);
    expect(dockCss).toMatch(/--chat-dialog-toolbar-layer-max-width: var\(--chat-dock-width\)/);
    expect(dockCss).toMatch(/\.top-stage-tools\[data-standalone-desktop="true"\] \{\s*right: var\(--chat-dock-right\)/);
  });

  it("starts the text field as tall as the input buttons and lets it grow to three lines", () => {
    expect(dockCss).toMatch(/\.input-layer__input \{[^}]*height: var\(--chat-dock-control-size\);/);
    expect(dockCss).toMatch(/\.input-layer__input \{[^}]*min-height: var\(--chat-dock-control-size\);/);
    expect(dockCss).toMatch(
      /max-height: calc\(var\(--chat-dock-control-size\) \+ 2 \* var\(--chat-dock-input-line\)\);/,
    );
    expect(dockCss).toMatch(/\.button\) \{[^}]*height: var\(--chat-dock-control-size\);/);
  });
});
