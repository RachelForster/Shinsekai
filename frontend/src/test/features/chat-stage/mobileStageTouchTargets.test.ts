// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { computeStageLayerZIndex, STAGE_SLOT_Z_BASE } from "../../../features/chat-stage/layers/zIndex";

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
const phoneStageCss: string = readFileSync("src/features/chat-stage/styles/phone-stage.css", "utf8");
const phoneControlsCss: string = readFileSync("src/features/chat-stage/components/PhoneStageControls.css", "utf8");
const phoneTopBarCss: string = readFileSync("src/features/chat-stage/components/PhoneStageTopBar.css", "utf8");
const connectionBannerCss: string = readFileSync("src/features/runtime-mode/P2pConnectionBanner.css", "utf8");
const stageDrawerCss: string = readFileSync("src/features/chat-stage/components/PhoneStageDrawer.css", "utf8");
const templateSummaryBarsCss: string = readFileSync("src/features/template-editor/TemplateSummaryBars.css", "utf8");

function readVarPx(css: string, name: string): number {
  const match = css.match(new RegExp(`${name}:\\s*(\\d+(?:\\.\\d+)?)px`));
  return match ? Number(match[1]) : 0;
}

describe("mobile chat stage >= 48x48 touch targets and mobile template layout", () => {
  it("keeps the line about the lost connection above the picture and below the panels", () => {
    const zIndex = Number(connectionBannerCss.match(/\[data-variant="stage"\] \{[^}]*z-index: (\d+);/s)?.[1]);
    expect(zIndex).toBeGreaterThan(computeStageLayerZIndex("hud", 99));
    expect(zIndex).toBeLessThan(STAGE_SLOT_Z_BASE.drawer);
    // The phone rule places the line; it must not put it back under the picture.
    expect(phoneTopBarCss).not.toMatch(/\.p2p-connection-banner \{[^}]*z-index/s);
  });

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
    // Choices are 54px high on a phone, in the theme's own shape and alignment.
    expect(mobileStageCss).toMatch(/\.options-layer \.options-layer__button \{[^}]*min-height: 54px !important;/s);
    expect(mobileStageCss).toMatch(
      /\.options-layer \.options-layer__button \{[^}]*border-radius: var\(--chat-option-border-radius, 14px\)/s,
    );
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

  it("sizes the phone stage's bar, action row, composer and drawer tiles for touch", () => {
    expect(chatStageCss).toContain('@import "./styles/phone-stage.css";');
    // Top bar: back, name and stats are 48px high; back is 48px wide.
    expect(phoneTopBarCss).toMatch(
      /:is\(\.phone-stage-top-bar__back, \.phone-stage-top-bar__title, \.phone-stage-top-bar__stats\) \{[^}]*height: 48px;/s,
    );
    expect(phoneTopBarCss).toMatch(/\.phone-stage-top-bar__back \{[^}]*width: 48px;/s);
    // Action row: plain icons, 44px high, sharing the row evenly.
    expect(phoneControlsCss).toMatch(/\.phone-stage-controls__button \{[^}]*height: 44px;[^}]*background: none;/s);
    expect(phoneControlsCss).toMatch(/\.phone-stage-controls__button > svg \{[^}]*width: 24px;[^}]*height: 24px;/s);
    expect(phoneControlsCss).toMatch(/\.phone-stage-controls__row \{[^}]*grid-auto-columns: minmax\(0, 1fr\);/s);
    // Composer: a 48px input, and the 48px send button of the input rules.
    expect(phoneStageCss).toMatch(
      /\.input-layer__input\.input-layer__input \{[^}]*height: 48px;[^}]*min-height: 48px;[^}]*font-size: 16px !important;/s,
    );
    expect(phoneStageCss).toContain("grid-template-columns: minmax(0, 1fr) auto !important;");
    // Drawer: pages of 92px rows in four columns, a 56px icon with its name below, colours from the stage theme.
    expect(stageDrawerCss).toMatch(
      /\.phone-stage-drawer__page \{[^}]*grid-auto-rows: 92px;[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/s,
    );
    expect(stageDrawerCss).toMatch(/\.phone-stage-drawer__tile-icon \{[^}]*width: 56px;[^}]*height: 56px;/s);
    expect(stageDrawerCss).toMatch(/\.phone-stage-drawer__tile \{[^}]*font-size: 12px;/s);
    // One page to a swipe, and the dock stands on the open drawer, whichever of its heights it has.
    expect(stageDrawerCss).toMatch(/\.phone-stage-drawer__pages \{[^}]*scroll-snap-type: x mandatory;/s);
    expect(stageDrawerCss).toContain("calc(var(--phone-stage-drawer-bottom) + var(--phone-stage-drawer-height))");
    for (const [selector, height] of [
      ['[data-state="open"]', "two-rows"],
      ['[data-state="open"][data-rows="1"]', "one-row"],
      ['[data-state="open"][data-paged="true"]', "paged"],
    ]) {
      expect(stageDrawerCss).toContain(
        `:has(> .phone-stage-drawer${selector}) {\n  --phone-stage-drawer-height: var(--phone-stage-drawer-${height});`,
      );
    }
  });

  it("draws the composer, the icons and the open drawer as one box without a line, under a dialogue box of its own", () => {
    // One plate, painted by the composer, down to the dock's floor or to the end of the open drawer.
    expect(phoneStageCss).toContain("--phone-dock-plate-floor: var(--stage-dock-floor);");
    expect(phoneStageCss).toMatch(/::before \{[^}]*background: var\(--phone-dock-plate\);/s);
    expect(stageDrawerCss).toMatch(
      /\.phone-stage-drawer\[data-state="open"\]\) \{[^}]*--phone-dock-plate-floor: var\(--phone-stage-drawer-bottom\);/s,
    );
    // No part on it has a ground of its own.
    const drawer = stageDrawerCss.match(/\n\.chat-stage > \.phone-stage-drawer \{([^}]*)\}/)?.[1] ?? "";
    expect(drawer).toContain("width: var(--phone-dock-width);");
    expect(drawer).not.toMatch(/background|border(?!-box)|box-shadow/);
    expect(stageDrawerCss).not.toContain(".phone-stage-drawer::before");
    expect(phoneStageCss).toMatch(/\.dialog-layer[^{]*\{[^}]*background: none/s);
    // The dialogue's plate ends with the dialogue, and there is a gap under it.
    expect(phoneStageCss).toMatch(/\.dialog-layer::before \{[^}]*bottom: 0;/s);
    expect(mobileStageCss).toMatch(/--mobile-stage-dialog-bottom:[^;]*\+\s+var\(--mobile-stage-stack-gap\)/s);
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
