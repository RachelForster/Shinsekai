// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const mainTsx: string = readFileSync("src/main.tsx", "utf8");
const chatStageCss: string = readFileSync("src/features/chat-stage/chat-stage.css", "utf8");
const tokensCss: string = readFileSync("src/shared/theme/tokens.css", "utf8");
const mediaLayersCss: string = readFileSync("src/features/chat-stage/styles/media-layers.css", "utf8");
const mobileStageCss: string = readFileSync("src/app/shell/mobile-chat-stage.css", "utf8");
const mobileStageControlsCss: string = readFileSync("src/app/shell/mobile-chat-stage-controls.css", "utf8");
const mobileStageInputCss: string = readFileSync("src/app/shell/mobile-chat-stage-input.css", "utf8");
const mobileStageThemeCss: string = readFileSync("src/app/shell/mobile-chat-stage-theme.css", "utf8");
const mobileStageModalsCss: string = readFileSync("src/app/shell/mobile-chat-stage-modals.css", "utf8");
const mobilePagesCss: string = readFileSync("src/app/shell/mobile-pages-adapt.css", "utf8");
const templateSummaryBarsCss: string = readFileSync("src/features/template-editor/TemplateSummaryBars.css", "utf8");

function readVarPx(css: string, name: string): number {
  const match = css.match(new RegExp(`${name}:\\s*(\\d+(?:\\.\\d+)?)px`));
  return match ? Number(match[1]) : 0;
}

describe("mobile chat stage >= 48x48 touch targets and mobile template layout", () => {
  it("imports mobile-pages-adapt.css and mobile-chat-stage.css after mobile-adapt.css", () => {
    const adaptIndex = mainTsx.indexOf("./app/shell/mobile-adapt.css");
    const pagesIndex = mainTsx.indexOf("./app/shell/mobile-pages-adapt.css");
    const stageIndex = mainTsx.indexOf("./app/shell/mobile-chat-stage.css");

    expect(adaptIndex).toBeGreaterThan(-1);
    expect(pagesIndex).toBeGreaterThan(adaptIndex);
    expect(stageIndex).toBeGreaterThan(pagesIndex);
    expect(mobileStageCss).toContain('@import "./mobile-chat-stage-controls.css";');
    expect(mobileStageCss).toContain('@import "./mobile-chat-stage-modals.css";');
    expect(mobileStageCss).toContain('@import "./mobile-chat-stage-input.css";');
  });

  it("allocates mobile stage zone heights sufficient for >= 48px controls", () => {
    expect(readVarPx(tokensCss, "--mobile-stage-top-bar-height")).toBeGreaterThanOrEqual(56);
    expect(readVarPx(tokensCss, "--mobile-stage-toolbar-height")).toBeGreaterThanOrEqual(56);
    expect(readVarPx(tokensCss, "--mobile-stage-input-height")).toBeGreaterThanOrEqual(60);
    expect(readVarPx(tokensCss, "--mobile-stage-option-font")).toBeGreaterThanOrEqual(17);
  });

  it("enforces >= 48x48px touch targets on stage HUD, input, toolbar, options, and modals (replay bar: replayBar.test)", () => {
    expect(mobileStageCss).toContain("--chat-input-button-size: 48px !important;");
    expect(mobileStageCss).toContain(".top-stage-tools__button");
    expect(mobileStageCss).toContain("width: 48px;");
    expect(mobileStageCss).toContain("height: 48px;");
    expect(mobileStageCss).toContain(".chat-stage__cg-button.button");
    expect(mobileStageCss).toContain("min-width: 48px;");
    expect(mobileStageCss).toContain("min-height: 48px;");
    expect(mobileStageCss).toContain("min-height: 54px !important;");
    expect(mobileStageCss).toContain("font-size: 14.5px;");
    expect(mobileStageCss).toContain("font-size: 15.5px;");
    expect(mobileStageCss).toContain(".token-usage-layer__chip");
    expect(mobileStageCss).toContain("overflow-x: hidden;");
    expect(mobileStageCss).toContain(".options-layer__item:is(");
    // Phone top tools open as a panel under the slim status bar instead of a scrolling row.
    expect(mobileStageCss).toMatch(/\.top-stage-tools__controls \{[^}]*position: absolute;[^}]*flex-wrap: wrap;/s);
    expect(mobileStageCss).toContain(".top-stage-tools .top-stage-tools__controls[hidden]");
    expect(mobileStageCss).toContain(
      "var(--chat-dialog-responsive-width, calc(var(--stage-vw, 100vw) - 2 * var(--mobile-stage-gutter)))",
    );
    expect(mobileStageCss).toContain("scale(var(--chat-dialog-composed-scale, 1))");
    // The phone input bar's own rules live in mobile-chat-stage-input.css.
    expect(mobileStageInputCss).toContain('[data-layout="pill"][data-has-attachments="true"]');
    expect(mobileStageCss).toContain("--mobile-stage-input-height: 124px;");
    // The phone input bar is one row in every layout, so attachments make it one height.
    expect(mobileStageCss).toContain(
      '.chat-stage[data-phone-layout="true"]:has(.input-layer[data-has-attachments="true"]) {',
    );
    expect(mobileStageCss).not.toContain("--mobile-stage-input-height: 178px;");

    expect(mobileStageControlsCss).toContain(".dialog-stage-controls__button.button");
    expect(mobileStageControlsCss).toContain('.dialog-stage-controls[data-density="compact"]');
    expect(mobileStageControlsCss).toContain(".dialog-stage-controls__overflow-menu");
    expect(mobileStageControlsCss).toMatch(/\.dialog-stage-controls__overflow-item\s*\{[^}]*min-height:\s*48px;/s);
    expect(chatStageCss).toContain('@import "./styles/controls-overflow-menu.css";');
    expect(mobileStageControlsCss).toContain("min-height: 48px;");
    expect(mobileStageControlsCss).toContain("padding: 4px 2px;");
    expect(mobileStageControlsCss).toContain("overflow-y: hidden;");
    expect(mobileStageControlsCss).toContain(".dialog-stage-controls__pill");
    expect(mobileStageControlsCss).toContain(".dialog-stage-controls__chat-settings-close.icon-button");
    expect(mobileStageControlsCss).toContain(".chat-replay-controls .chat-replay-icon");

    expect(mobileStageInputCss).toContain(".input-layer__quick-submit");
    expect(mobileStageInputCss).toContain("width: 48px !important;");
    expect(mobileStageInputCss).toContain("height: 48px !important;");

    expect(mobileStageModalsCss).toContain(".chat-stage-modal__close.icon-button");
    expect(mobileStageModalsCss).toContain(".dialog.chat-theme-picker__dialog :is(.button, .icon-button)");
    expect(mobileStageModalsCss).toContain("display: flex;");
    expect(mobileStageModalsCss).toContain(".chat-history__voice-toggle .switch");
    expect(mobileStageModalsCss).toContain(".chat-history__checkbox");
    expect(mobileStageModalsCss).toContain("width: 48px;");
    expect(mobileStageModalsCss).toContain("height: 48px;");
    expect(mobileStageModalsCss).toContain("min-width: 48px;");
    expect(mobileStageModalsCss).toContain("min-height: 48px;");
  });

  it("keeps mobile template editor cards and touch controls properly styled", () => {
    expect(mobilePagesCss).toContain(".app-shell .template-summary-bar--interactive");
    expect(mobilePagesCss).toContain(".app-shell .template-page__footer");
    expect(mobilePagesCss).toContain("min-height: 48px;");
    expect(templateSummaryBarsCss).toContain("user-select: text;");
    expect(templateSummaryBarsCss).not.toContain("user-select: none;");
  });

  it("pins template editor launch footer to the bottom on mobile with keyboard and scroll clearance", () => {
    const footerMatch = mobilePagesCss.match(/\.app-shell \.template-page__footer\s*\{([^}]+)\}/);
    expect(footerMatch).not.toBeNull();
    const footerBlock = footerMatch?.[1] ?? "";
    expect(footerBlock).toContain("position: fixed;");
    expect(footerBlock).toContain("bottom: calc(74px + env(safe-area-inset-bottom, 0px));");
    expect(footerBlock).toContain("z-index: 35;");
    expect(footerBlock).not.toContain("position: static;");

    expect(mobilePagesCss).toMatch(
      /\.app-shell \.template-page__footer\.template-page__footer--single\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(mobilePagesCss).toMatch(
      /\.app-shell \.template-page:has\(\.template-page__footer\)\s*\{[^}]*padding-bottom:/s,
    );
    expect(mobilePagesCss).toMatch(
      /\.app-shell:has\(\.mobile-bottom-nav\[data-keyboard-open="true"\]\)\s+\.template-page__footer\s*\{[^}]*bottom:\s*0;/s,
    );
  });

  it("sizes mobile stage sprites proportionally to stage height instead of capping width", () => {
    expect(tokensCss).toContain("--mobile-stage-sprite-height-ratio: 86%;");
    expect(mobileStageCss).toContain("--mobile-stage-sprite-top-clearance:");
    expect(mobileStageCss).toMatch(
      // The page leaves the phone layout off in the mini avatar.
      /\.chat-stage\[data-phone-layout="true"\] \.sprite-layer__image\s*\{[^}]*width:\s*auto;[^}]*var\(--mobile-stage-sprite-height-ratio,\s*86%\)[^}]*var\(--mobile-stage-sprite-top-clearance\)[^}]*max-width:\s*none;/s,
    );
    expect(mobileStageCss).not.toContain("height: min(74dvh, 80%);");
    expect(mediaLayersCss).toMatch(
      /\.chat-stage\[data-mobile-stage="true"\]:not\(\[data-mini-avatar="true"\]\) \.sprite-layer__image\s*\{[^}]*width:\s*auto;[^}]*var\(--mobile-stage-sprite-height-ratio,\s*86%\)[^}]*max-width:\s*none;/s,
    );
  });

  it("clips only the status text to a theme's ribbon, so the tools panel under the bar stays visible", () => {
    expect(mobileStageCss).toContain('@import "./mobile-chat-stage-theme.css";');
    expect(mobileStageThemeCss).toMatch(
      /\.top-stage-tools\.top-stage-tools\.top-stage-tools \{[^}]*clip-path: none;[^}]*\}/,
    );
    expect(mobileStageThemeCss).toMatch(/\.top-stage-tools__status \{[^}]*clip-path: polygon\(/);
  });

  it("keeps a name in brackets in line with the dialogue on a phone", () => {
    expect(mobileStageThemeCss).toMatch(
      /@container style\(--chat-name-brackets: on\) \{\s*\.chat-stage\[data-phone-layout="true"\] \.dialog-layer \.dialog-layer__name \{[^}]*min-height: 0;[^}]*padding: 0;/,
    );
  });
});
