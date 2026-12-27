import { readFileSync } from "node:fs";

import { expect, test, type Locator, type Page } from "@playwright/test";

import type { ChatThemeManifest } from "../src/shared/theme/chatTheme";

/**
 * The chat stage UI, checked in the theme customizer's preview: the dock at every size, the toolbar
 * tab, the phone input row and the phone pages. Run by playwright.stage-ui.config.ts; with
 * STAGE_UI_DEMO=1 the same steps play slowly enough to watch and are saved as a video.
 */
const demo = process.env.STAGE_UI_DEMO === "1";
const themeJsonPath = process.env.STAGE_UI_THEME_JSON;
type ThemeTokens = NonNullable<ChatThemeManifest["tokens"]>;
const SLIDER_MAX = 12;
const PHONE = 2;
const DESKTOP = 7;
const LARGEST = 12;

const stageOf = (page: Page) => page.locator(".chat-theme-customizer__preview-stage");
const pause = (page: Page, ms: number) => page.waitForTimeout(demo ? ms : Math.min(ms, 250));

async function openPreview(page: Page) {
  await page.goto("/#/settings/system/chat-themes/customize");
  await expect(stageOf(page)).toBeVisible({ timeout: 60_000 });
  if (themeJsonPath) {
    await page.getByRole("button", { exact: true, name: "JSON" }).click();
    const dialog = page
      .locator("[role=dialog], .dialog")
      .filter({ has: page.locator("textarea") })
      .last();
    await dialog.locator("textarea").fill(readFileSync(themeJsonPath, "utf8"));
    await dialog.locator("button").last().click();
    await expect(dialog).toBeHidden();
  }
  await page.locator(".chat-theme-preview__tool").last().click();
  await pause(page, 600);
}

/** Changes the theme through the customizer's own JSON dialog; the enlarged preview covers its button meanwhile. */
async function changeTheme(page: Page, change: (tokens: ThemeTokens) => void) {
  const enlarge = page.locator(".chat-theme-preview__tool").last();
  await enlarge.click();
  await page.getByRole("button", { exact: true, name: "JSON" }).click();
  const dialog = page
    .locator("[role=dialog], .dialog")
    .filter({ has: page.locator("textarea") })
    .last();
  const draft = JSON.parse(await dialog.locator("textarea").inputValue());
  change(draft.tokens);
  await dialog.locator("textarea").fill(JSON.stringify(draft));
  await dialog.locator("button").last().click();
  await expect(dialog).toBeHidden();
  await enlarge.click();
  await pause(page, 1200);
}

/** The parts of the dock touch in a theme with this placement; the theme the preview opens with has another. */
const placeToolbarOnDialog = (page: Page) =>
  changeTheme(page, (tokens) => {
    tokens.toolbar = { ...tokens.toolbar, placement: "dialog-top" };
  });

async function setSize(page: Page, position: number) {
  await page.locator(".chat-theme-preview__size-slider").evaluate((slider, value) => {
    const input = slider as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, position);
  await page.waitForTimeout(demo ? 60 : 250);
}

/** Drags the size in small steps, so a recording shows the stage changing smoothly. */
async function glideSize(page: Page, from: number, to: number) {
  const steps = Math.max(1, Math.round(Math.abs(to - from) * (demo ? 20 : 1)));
  for (let index = 1; index <= steps; index += 1) {
    await setSize(page, Number((from + ((to - from) * index) / steps).toFixed(2)));
  }
  await page.waitForTimeout(350);
}

interface DockMeasure {
  dialog: number[];
  input: number[];
  name: number[] | null;
  placement: string | null;
  railClipped: boolean;
  size: string;
  stage: number[];
  tab: number[];
  uiScale: number;
}

/** Positions in the stage's own pixels: [left, top, right, bottom]. */
async function measureDock(page: Page): Promise<DockMeasure> {
  return stageOf(page).evaluate((stage) => {
    const host = stage as HTMLElement;
    const frame = host.getBoundingClientRect();
    const ratio = frame.width / host.offsetWidth;
    const box = (selector: string) => {
      const node = host.querySelector(selector);
      if (!node) {
        return null;
      }
      const rect = node.getBoundingClientRect();
      return [rect.left - frame.left, rect.top - frame.top, rect.right - frame.left, rect.bottom - frame.top].map(
        (value) => Math.round(value / ratio),
      );
    };
    const rail = host.querySelector(".dialog-stage-controls__rail");
    return {
      dialog: box(".dialog-layer") ?? [],
      input: box(".input-layer") ?? [],
      name: box(".dialog-layer__name"),
      placement: host.querySelector(".dialog-toolbar-layer")?.getAttribute("data-placement") ?? null,
      railClipped: rail ? rail.scrollWidth > rail.clientWidth + 1 : false,
      size: `${host.offsetWidth}x${host.offsetHeight}`,
      stage: [0, 0, host.offsetWidth, host.offsetHeight],
      tab: box(".dialog-stage-controls__surface") ?? [],
      uiScale: Number(getComputedStyle(host).getPropertyValue("--chat-ui-window-scale") || "1"),
    };
  });
}

const radiusOf = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).borderRadius);

test.describe("chat stage UI", () => {
  test.beforeEach(async ({ page }) => {
    await openPreview(page);
  });

  for (const joined of [false, true]) {
    test(`the dock holds together at every size from phone to 2K${joined ? ", with the toolbar on the dialog" : ""}`, async ({
      page,
    }) => {
      if (joined) await placeToolbarOnDialog(page);
      const problems: string[] = [];
      let joinedSizes = 0;
      let previous = 0;
      for (let position = 0; position <= SLIDER_MAX; position += demo ? 1 : 0.25) {
        await glideSize(page, previous, position);
        previous = position;
        const dock = await measureDock(page);
        const issues: string[] = [];
        if (dock.railClipped) {
          issues.push("toolbar buttons are cut off");
        }
        if (dock.tab[0] < 0 || dock.tab[2] > dock.stage[2] + 1) {
          issues.push("toolbar leaves the stage");
        }
        if (dock.dialog[1] < 0 || dock.input[3] > dock.stage[3] + 1) {
          issues.push("dock leaves the stage");
        }
        if (dock.placement === "dialog-top") {
          // The joined dock: this placement has the dialog stand directly on the input bar.
          joinedSizes += 1;
          if (Math.abs(dock.input[1] - dock.dialog[3]) > 2) {
            issues.push(`gap of ${dock.input[1] - dock.dialog[3]}px between dialog and input`);
          }
          if (Math.abs(dock.tab[3] - dock.dialog[1]) > 3) {
            issues.push(`toolbar is ${dock.tab[3] - dock.dialog[1]}px off the dialog's top edge`);
          }
          if (dock.name && dock.tab[0] < dock.name[2] && dock.tab[1] < dock.name[3] && dock.tab[3] > dock.name[1]) {
            issues.push("toolbar covers the name tag");
          }
          if (dock.name && dock.tab[3] - dock.tab[1] > dock.name[3] - dock.name[1] + 2) {
            issues.push("toolbar is taller than the name tag");
          }
        }
        if (issues.length > 0) {
          problems.push(`${position.toFixed(2)} (${dock.size}): ${issues.join("; ")}`);
        }
      }
      expect(problems).toEqual([]);
      if (joined) expect(joinedSizes).toBeGreaterThan(20);
    });
  }

  test("touching corners are square, free corners keep their rounding", async ({ page }) => {
    await placeToolbarOnDialog(page);
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    expect((await measureDock(page)).placement).toBe("dialog-top");
    const px = (value: string) => value.split(" ").map((part) => Number.parseFloat(part));
    const corners = (value: string) => {
      const [a, b = a, c = a, d = b] = px(value);
      return { bottomLeft: d, bottomRight: c, topLeft: a, topRight: b };
    };
    const dialog = corners(await radiusOf(stage.locator(".dialog-layer")));
    const input = corners(await radiusOf(stage.locator(".input-layer")));
    const tab = corners(await radiusOf(stage.locator(".dialog-stage-controls__surface")));
    expect([dialog.topRight, dialog.bottomLeft, dialog.bottomRight], "dialog corners that touch").toEqual([0, 0, 0]);
    expect([input.topLeft, input.topRight], "input corners that touch").toEqual([0, 0]);
    expect([tab.bottomLeft, tab.bottomRight], "toolbar corners that touch").toEqual([0, 0]);
    await pause(page, 1500);
  });

  test("the whole UI grows on a large screen", async ({ page }) => {
    await setSize(page, DESKTOP);
    const base = await measureDock(page);
    await glideSize(page, DESKTOP, LARGEST);
    const large = await measureDock(page);
    const height = (dock: DockMeasure) => dock.input[3] - (dock.name?.[1] ?? dock.dialog[1]);
    expect(large.uiScale).toBeGreaterThan(1.3);
    // The dock keeps a similar share of the screen instead of staying the same number of pixels.
    expect(height(large) / large.stage[3]).toBeGreaterThan((height(base) / base.stage[3]) * 0.75);
    await pause(page, 1500);
  });

  test("each element enters from the edge it is docked to", async ({ page }) => {
    await setSize(page, DESKTOP);
    const offsets = await stageOf(page).evaluate((stage) => {
      const read = (selector: string) => {
        const node = stage.querySelector(selector);
        if (!node) {
          return null;
        }
        const probe = document.createElement("i");
        probe.style.cssText = "position:absolute;left:var(--stage-entry-x);top:var(--stage-entry-y)";
        node.appendChild(probe);
        const style = getComputedStyle(probe);
        const result = [Number.parseFloat(style.left), Number.parseFloat(style.top)];
        probe.remove();
        return result;
      };
      return { dialog: read(".dialog-layer"), input: read(".input-layer"), top: read(".top-stage-tools") };
    });
    // Bottom-docked parts come up from below, the top tools come down from above.
    expect(offsets.dialog?.[0]).toBe(0);
    expect(offsets.dialog?.[1]).toBeGreaterThan(0);
    expect(offsets.input?.[1]).toBeGreaterThan(0);
    expect(offsets.top?.[0]).toBe(0);
    expect(offsets.top?.[1]).toBeLessThan(0);
    const animation = await stageOf(page)
      .locator(".dialog-layer")
      .evaluate((node) => getComputedStyle(node).animationName);
    expect(animation).toBe("stage-edge-in");
  });

  test("a theme can dock, offset and vary elements by tier", async ({ page }) => {
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    const boxOf = async (selector: string) => {
      const box = await stage.locator(selector).first().boundingBox();
      const frame = await stage.boundingBox();
      if (!box || !frame) {
        throw new Error(`no box for ${selector}`);
      }
      return { bottom: frame.y + frame.height - (box.y + box.height), left: box.x - frame.x, top: box.y - frame.y };
    };
    const dialogBefore = await boxOf(".dialog-layer");

    await changeTheme(page, (tokens) => {
      tokens.topTools = { ...tokens.topTools, dock: { anchor: "bottom-left" } };
      tokens.dialog = { ...tokens.dialog, dock: { offsetY: -30 } };
      tokens.tiers = { phone: { dialog: { dock: { offsetY: -60 } } } };
    });

    const tools = await boxOf(".top-stage-tools");
    const frame = await stage.boundingBox();
    expect(tools.left).toBeLessThan((frame?.width ?? 0) * 0.2);
    expect(tools.bottom).toBeLessThan((frame?.height ?? 0) * 0.2);
    const ratio = (frame?.width ?? 1) / (await stage.evaluate((node) => (node as HTMLElement).offsetWidth));
    const uiScale = (await measureDock(page)).uiScale;
    const dialogAfter = await boxOf(".dialog-layer");
    expect(Math.abs(dialogBefore.top - dialogAfter.top - 30 * ratio * uiScale)).toBeLessThan(3);

    // The phone tier moves the dialog by its own amount.
    await glideSize(page, DESKTOP, PHONE);
    const offset = await stage.locator(".dialog-layer").evaluate((node) => getComputedStyle(node).translate);
    expect(offset).toBe("0px -60px");
    await pause(page, 1200);
  });

  test("the background picker offers nine scenes and stays on screen", async ({ page }) => {
    const picker = page.locator(".chat-theme-preview__backdrop-picker").last();
    const grid = picker.locator(".chat-theme-preview__backdrop-grid");
    const picture = stageOf(page).locator(".chat-theme-preview__backdrop-img");
    const onScreen = async () => {
      const box = await grid.boundingBox();
      const view = page.viewportSize();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(view!.width + 1);
    };
    // Enlarged preview, a desktop stage and a phone stage, then the small preview on a narrow page.
    for (const size of [DESKTOP, PHONE]) {
      await setSize(page, size);
      await picker.locator(".chat-theme-preview__backdrop-button").click();
      await expect(grid.locator(".chat-theme-preview__backdrop-option")).toHaveCount(9);
      await onScreen();
      if (process.env.STAGE_UI_SHOTS) {
        await page.screenshot({ path: `${process.env.STAGE_UI_SHOTS}/background-picker-${size}.png` });
      }
      const before = await picture.getAttribute("src");
      await grid.locator(".chat-theme-preview__backdrop-option:not([aria-pressed=true])").nth(size).click();
      await expect(grid).toHaveCount(0);
      await expect(picture).not.toHaveAttribute("src", before ?? "");
      expect(await picture.evaluate((node) => (node as HTMLImageElement).decode().then(() => true))).toBe(true);
      await pause(page, 1200);
    }
    await page.locator(".chat-theme-preview__tool").last().click();
    await page.setViewportSize({ height: 800, width: 400 });
    await picker.locator(".chat-theme-preview__backdrop-button").scrollIntoViewIfNeeded();
    await picker.locator(".chat-theme-preview__backdrop-button").click();
    await expect(grid.locator(".chat-theme-preview__backdrop-option")).toHaveCount(9);
    await onScreen();
    await page.keyboard.press("Escape");
    await expect(grid).toHaveCount(0);
  });

  test("the desktop toolbar opens chat settings as a popover", async ({ page }) => {
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    await stage.locator(".dialog-stage-controls__rail button:has(svg.lucide-settings)").first().click();
    await expect(stage.locator(".dialog-stage-controls__chat-settings")).toBeVisible();
    await expect(stage.locator(".mobile-stage-page")).toHaveCount(0);
    await pause(page, 1500);
    await page.keyboard.press("Escape");
  });

  test("the phone input is one row and grows with the text", async ({ page }) => {
    await glideSize(page, DESKTOP, PHONE);
    const stage = stageOf(page);
    const row = stage.locator('.input-layer[data-phone-row="true"]');
    await expect(row).toBeVisible();
    const textarea = row.locator("textarea");
    const send = row.locator(".input-layer__quick-submit");
    const more = row.locator(".phone-stage-controls__button[aria-haspopup=dialog]");
    const middle = async (locator: Locator) => {
      const box = await locator.boundingBox();
      return box ? box.y + box.height / 2 : Number.NaN;
    };
    expect(Math.abs((await middle(send)) - (await middle(textarea)))).toBeLessThan(12);
    // The icons are a row of their own under the text.
    expect((await middle(more)) - (await middle(textarea))).toBeGreaterThan(24);

    const heightOf = () => textarea.evaluate((node) => (node as HTMLElement).offsetHeight);
    const oneLine = await heightOf();
    await textarea.fill("第一行\n第二行\n第三行");
    await pause(page, 900);
    const threeLines = await heightOf();
    expect(threeLines).toBeGreaterThan(oneLine);
    await textarea.fill("1\n2\n3\n4\n5\n6\n7\n8");
    await pause(page, 900);
    expect(await heightOf()).toBeLessThanOrEqual(threeLines + 2);
    await textarea.fill("");

    const drawer = stage.locator('.phone-stage-drawer[data-state="open"]');
    await more.click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".phone-stage-drawer__tile").first()).toBeVisible();
    await pause(page, 1500);
    await more.click();
    await expect(drawer).toHaveCount(0);
  });

  test("on a phone, toolbar panels open as a page with a back button", async ({ page }) => {
    await glideSize(page, DESKTOP, PHONE);
    const stage = stageOf(page);
    const pageView = stage.locator(".mobile-stage-page");
    const drawer = stage.locator('.phone-stage-drawer[data-state="open"]');
    const more = stage.locator(".phone-stage-controls__button[aria-haspopup=dialog]");

    await more.click();
    await expect(drawer).toBeVisible();
    await pause(page, 1500);
    await drawer.locator('[data-tile-id="chat-settings"]').click();
    await expect(pageView).toBeVisible();
    await expect(drawer).toHaveCount(0);
    const covers = await pageView.evaluate((node) => {
      const host = node.closest(".chat-theme-customizer__preview-stage") as HTMLElement;
      const page = node.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      return [Math.abs(Math.round(page.width - frame.width)), Math.abs(Math.round(page.height - frame.height))];
    });
    expect(covers).toEqual([0, 0]);
    const toggle = pageView.locator("input[type=checkbox]").first();
    const before = await toggle.isChecked();
    await toggle.dispatchEvent("click");
    await expect(pageView).toBeVisible();
    expect(await toggle.isChecked()).toBe(!before);
    await toggle.dispatchEvent("click");
    await pause(page, 1500);
    await pageView.locator(".mobile-stage-page__back").click();
    await expect(pageView).toHaveCount(0);
  });

  test("the editor edits position, entrance and per-size overrides", async ({ page }) => {
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    // The enlarged preview covers the editor: shrink it while editing.
    await page.locator(".chat-theme-preview__tool").last().click();
    const editor = page.locator(".chat-theme-customizer__editor");
    await editor.locator(".chat-theme-customizer__section-tabs[role=tablist] button").nth(1).click();
    const placement = editor.locator("[data-placement-block=dialog]");
    await expect(placement).toBeVisible();
    const offsetY = placement.locator("input[type=range]").nth(1);
    const dialogLayer = stage.locator(".dialog-layer");
    const translateOf = () => dialogLayer.evaluate((node) => getComputedStyle(node).translate);
    const before = await translateOf();

    // How the dialog arrives: it slides in, until the theme has it appear at once.
    await expect(dialogLayer).toHaveCSS("animation-duration", "0.22s");
    await placement.getByRole("combobox", { name: "进场方式" }).click();
    await page.getByRole("option", { name: "直接出现" }).click();
    await expect(dialogLayer).toHaveCSS("animation-duration", "1e-05s");

    // Editing the phone's own values turns the preview into a phone, where the change shows.
    await editor.locator("[data-edit-tier=phone]").click();
    await expect(stage.locator('.input-layer[data-phone-row="true"]')).toBeVisible();
    await offsetY.evaluate((node) => {
      const input = node as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "-40");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect.poll(translateOf).toBe("0px -40px");
    await expect(editor.locator("[data-edit-tier=phone] .chat-theme-customizer__tier-count")).toHaveText("1");
    await pause(page, 1200);

    // The desktop keeps its place, and the phone has its own again afterwards.
    await glideSize(page, PHONE, DESKTOP);
    expect(await translateOf()).toBe(before);
    await glideSize(page, DESKTOP, PHONE);
    expect(await translateOf()).toBe("0px -40px");
    await pause(page, 1200);
  });

  test("a theme can decorate the dialog, the cursor and the input edge", async ({ page }) => {
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    await changeTheme(page, (tokens) => {
      tokens.dialog = { ...tokens.dialog, overlayImage: "decor-test.svg", overlayOpacity: 0.5 };
      tokens.input = { ...tokens.input, topLine: "linear-gradient(90deg, transparent, #ffffff, transparent)" };
    });

    const pseudo = (selector: string, which: string) =>
      stage
        .locator(selector)
        .first()
        .evaluate((node, name) => {
          const style = getComputedStyle(node, name);
          return { content: style.content, image: style.backgroundImage, opacity: style.opacity };
        }, which);
    const overlay = await pseudo(".dialog-layer", "::before");
    expect(overlay.image).toContain("decor-test.svg");
    expect(overlay.opacity).toBe("0.5");
    const line = await pseudo(".input-layer", "::after");
    expect(line.image).toContain("linear-gradient");
  });

  test("the preview can use a character of the user's, checked, with the built-in one as fallback", async ({
    page,
  }) => {
    await setSize(page, DESKTOP);
    const stage = stageOf(page);
    const sprite = stage.locator(".chat-theme-preview__sprite-img");
    await expect(sprite).toHaveAttribute("data-preview-character", "hoshina");
    await page.locator("[data-preview-character-button]").click();
    const panel = page.locator(".chat-theme-preview__character-panel");
    await expect(panel.locator(".chat-theme-preview__character-check")).toHaveAttribute("data-check", "fallback");
    const box = await panel.boundingBox();
    const view = page.viewportSize();
    expect(box && view && box.x >= 0 && box.x + box.width <= view.width).toBeTruthy();

    const own = panel.locator(".chat-theme-preview__character-list button");
    const count = await own.count();
    for (let index = 1; index < count; index += 1) {
      await own.nth(index).click();
      await pause(page, 500);
      const check = await panel.locator(".chat-theme-preview__character-check").getAttribute("data-check");
      // A character that passes the check is shown; one that fails leaves the built-in character.
      await expect(sprite).toHaveAttribute("data-preview-character", check === "ok" ? "custom" : "hoshina");
    }
    await own.first().click();
    await expect(sprite).toHaveAttribute("data-preview-character", "hoshina");
    if (process.env.STAGE_UI_SHOTS) {
      await page.locator("[data-preview-character-button]").click();
      await page.screenshot({ path: `${process.env.STAGE_UI_SHOTS}/character-picker.png` });
    }
  });
});
