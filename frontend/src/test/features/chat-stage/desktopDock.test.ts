// @ts-ignore
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stageCss = readFileSync("src/features/chat-stage/chat-stage.css", "utf8");
const dockCss = readFileSync("src/features/chat-stage/styles/desktop-dock.css", "utf8");

describe("desktop dock alignment styles", () => {
  it("is loaded by the chat stage", () => {
    expect(stageCss).toContain('@import "./styles/desktop-dock.css";');
  });

  it("only applies to desktop widths", () => {
    expect(dockCss).toMatch(/^@media \(min-width: 861px\) \{/m);
  });

  it("gives the dialog, toolbar, input and top tools one shared width and right edge", () => {
    expect(dockCss).toContain("--chat-dock-width: min(");
    expect(dockCss).toMatch(/\.dialog-stack \{\s*width: calc\(var\(--chat-dock-width\)/);
    expect(dockCss).toMatch(/--chat-dialog-toolbar-layer-max-width: var\(--chat-dock-width\)/);
    expect(dockCss).toMatch(/\.top-stage-tools\[data-standalone-desktop="true"\] \{\s*right: var\(--chat-dock-right\)/);
  });

  it("keeps the text field exactly as tall as the input buttons", () => {
    expect(dockCss).toMatch(/\.input-layer__input \{[^}]*height: var\(--chat-dock-control-size\);/);
    expect(dockCss).toMatch(/max-height: var\(--chat-dock-control-size\);/);
    expect(dockCss).toMatch(/\.button\) \{[^}]*height: var\(--chat-dock-control-size\);/);
  });
});
