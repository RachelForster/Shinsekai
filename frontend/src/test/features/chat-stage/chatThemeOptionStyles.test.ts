// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const optionsLayerCss: string = readFileSync("src/features/chat-stage/styles/options-layer.css", "utf8");
const previewIsolationCss: string = readFileSync(
  "src/features/chat-stage/theme/customizer/chat-theme-preview-isolation.css",
  "utf8",
);
const previewComponentTsx: string = readFileSync("src/features/chat-stage/theme/ChatThemePreview.tsx", "utf8");

describe("chat option button styling and preview isolation", () => {
  it("binds option hover/active CSS variables cleanly without invalid ', none' box-shadow lists", () => {
    expect(optionsLayerCss).toContain("--chat-option-hover-box-shadow");
    expect(optionsLayerCss).toContain("--chat-option-hover-border-radius");
    expect(optionsLayerCss).toContain("--chat-option-active-border-radius");
    expect(optionsLayerCss).not.toMatch(/box-shadow:[^;]*,\s*none\)/);
  });

  it("isolates #chat-theme-preview-panel .chat-stage controls from outer .app-shell M3 overrides", () => {
    expect(previewComponentTsx).toContain('import "./customizer/chat-theme-preview-isolation.css";');
    expect(previewIsolationCss).toContain("#chat-theme-preview-panel .chat-stage .options-layer__button.button");
    expect(previewIsolationCss).toContain(
      '#chat-theme-preview-panel\n  .chat-stage[data-option-preview-state="hover"]\n  .options-layer__item:first-child\n  .options-layer__button.button',
    );
    expect(previewIsolationCss).toContain(
      '#chat-theme-preview-panel\n  .chat-stage[data-option-preview-state="active"]\n  .options-layer__item:first-child\n  .options-layer__button.button',
    );
    expect(previewIsolationCss).toContain(
      "#chat-theme-preview-panel .chat-stage .dialog-stage-controls__button.button",
    );
    expect(previewIsolationCss).toContain("#chat-theme-preview-panel .chat-stage .input-layer__input.textarea");
    expect(previewIsolationCss).toContain("#chat-theme-preview-panel .chat-stage .input-layer__send.button--primary");
  });
});
