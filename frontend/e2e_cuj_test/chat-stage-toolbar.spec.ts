import { expect, test, type Page } from "@playwright/test";

import { goToRoute, openControlledApp } from "./controlledApp";

/** The toolbar over the input: what it holds, when it shows, and that every action stays in reach. */
test.setTimeout(90_000);

const toolbar = (page: Page, name: string) => page.getByRole("toolbar", { name });
const surface = (page: Page) => page.locator(".dialog-stage-controls__surface");

async function openStage(page: Page, language: "zh_CN" | "en" = "zh_CN") {
  await openControlledApp(page, "/settings/api");
  if (language === "en") {
    const field = page.locator(".field-row").filter({ has: page.getByText("界面语言", { exact: true }) });
    await field.getByRole("combobox").click();
    await page.getByRole("option", { exact: true, name: "English" }).click();
    await expect(page.getByText("Interface language", { exact: true })).toBeVisible();
  }
  await goToRoute(page, "/chat");
  await expect(page.locator(".options-layer__button").first()).toBeVisible({ timeout: 60_000 });
}

async function pickFirstOption(page: Page) {
  await page.locator(".options-layer__button").first().click();
  await expect(page.locator(".dialog-layer__text")).toBeVisible();
}

test("reveals the themed dialog toolbar when hovering the dialog", async ({ page }) => {
  await openStage(page);
  const dialog = page.locator(".dialog-layer");
  await expect(surface(page)).toHaveCSS("opacity", "0");

  await page.getByRole("list", { name: "对话选项" }).hover();
  await expect(surface(page)).toHaveCSS("opacity", "1");
  await pickFirstOption(page);
  await page.mouse.move(10, 300);
  await expect(surface(page)).toHaveCSS("opacity", "0");
  await dialog.hover();
  await expect(surface(page)).toHaveCSS("opacity", "1");

  await toolbar(page, "聊天舞台操作").getByRole("button", { exact: true, name: "锁定聊天操作" }).click();
  await page.mouse.move(10, 300);
  await expect(page.locator(".dialog-toolbar-layer")).toHaveAttribute("data-locked", "true");
  await expect(surface(page)).toHaveCSS("opacity", "1");

  await toolbar(page, "聊天舞台操作").getByRole("button", { exact: true, name: "解锁聊天操作" }).click();
  await page.mouse.click(10, 300);
  await expect(surface(page)).toHaveCSS("opacity", "0");
});

/** Whether these stand in one row inside the window with nothing on top of them. */
function readRow(page: Page, name: string) {
  return toolbar(page, name)
    .getByRole("button")
    .evaluateAll((buttons) => {
      const bounds = buttons.map((button) => button.getBoundingClientRect());
      const reaches = (rect: DOMRect, index: number) =>
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest("button") ===
        buttons[index];
      return {
        clickable: bounds.every(reaches),
        inWindow: bounds.every((rect) => rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight),
        rows: new Set(bounds.map((rect) => Math.round(rect.top))).size,
      };
    });
}

const ACTIONS = {
  en: [
    "Lock chat actions",
    "Open history",
    "Auto-play",
    "Retry reply",
    "Share screen",
    "Video call",
    "Chat settings",
    "Chat appearance settings",
    "Close chat",
  ],
  zh_CN: [
    "锁定聊天操作",
    "打开历史",
    "自动播放",
    "重试回复",
    "共享屏幕",
    "视频通话",
    "聊天设置",
    "聊天界面设置",
    "关闭聊天",
  ],
};
const TOOLBAR = { en: "Chat stage actions", zh_CN: "聊天舞台操作" };
const MORE = { en: "More controls", zh_CN: "更多操作" };

for (const language of ["zh_CN", "en"] as const) {
  test(`keeps every dialog action in reach on a single row across window widths (${language})`, async ({ page }) => {
    await openStage(page, language);
    await pickFirstOption(page);
    let folded = 0;
    for (const width of [1600, 1280, 1000, 800, 765]) {
      await test.step(`${width}px`, async () => {
        await page.setViewportSize({ height: 720, width });
        await page.mouse.move(8, 300);
        await expect(surface(page)).toHaveCSS("opacity", "0");
        await page.locator(".dialog-layer").hover();
        await expect(surface(page)).toHaveCSS("opacity", "1");
        await expect.poll(() => readRow(page, TOOLBAR[language])).toEqual({ clickable: true, inWindow: true, rows: 1 });

        const row = toolbar(page, TOOLBAR[language]).getByRole("button");
        const shown = await row.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
        const more = shown.indexOf(MORE[language]);
        if (more < 0) {
          expect(shown).toEqual(ACTIONS[language]);
          return;
        }
        // What the row has no room for is behind its last button, and the most used stay in the row.
        folded += 1;
        expect(more).toBe(shown.length - 1);
        expect(shown.slice(0, 3)).toEqual(ACTIONS[language].slice(0, 3));
        await row.last().click();
        const menu = page.getByRole("menu", { name: MORE[language] });
        await expect(menu).toBeInViewport({ ratio: 1 });
        const rest = await menu.getByRole("menuitem").allTextContents();
        expect([...shown.slice(0, -1), ...rest].sort()).toEqual([...ACTIONS[language]].sort());
        // A click beside it closes the menu and takes the focus off the row, so the row can hide again.
        await page.mouse.click(8, 300);
        await expect(menu).toHaveCount(0);
      });
    }
    // The long English labels do not fit into a narrow window; the Chinese ones do.
    expect(folded).toBe(language === "en" ? 2 : 0);
  });
}

test("while there are choices, one menu holds every action", async ({ page }) => {
  await openStage(page);
  await page.getByRole("list", { name: "对话选项" }).hover();
  await expect(surface(page)).toHaveCSS("opacity", "1");
  await expect(toolbar(page, "聊天舞台操作").getByRole("button")).toHaveCount(1);
  await toolbar(page, "聊天舞台操作").getByRole("button", { exact: true, name: "更多操作" }).click();
  const menu = page.getByRole("menu", { name: "更多操作" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("menuitem")).toHaveText(ACTIONS.zh_CN);
  await menu.getByRole("menuitem", { name: "打开历史" }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "对话历史记录" })).toBeVisible();
});

test("the screen settings button sits next to screen share, and only while a screen is shared", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = Object.assign(document.createElement("canvas"), { height: 240, width: 320 });
      const context = canvas.getContext("2d")!;
      // Not black: a black picture counts as one that shows nothing.
      context.fillStyle = "teal";
      window.setInterval(() => context.fillRect(0, 0, canvas.width, canvas.height), 100);
      return canvas.captureStream(10);
    };
  });
  await openStage(page);
  await pickFirstOption(page);
  await page.locator(".dialog-layer").hover();
  const row = toolbar(page, "聊天舞台操作").getByRole("button");
  const names = () => row.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  await expect.poll(names).toEqual(ACTIONS.zh_CN);

  await toolbar(page, "聊天舞台操作").getByRole("button", { exact: true, name: "共享屏幕" }).click();
  await expect(page.locator(".toast").filter({ hasText: "已开始共享屏幕" })).toBeVisible();
  const shared = [...ACTIONS.zh_CN];
  shared.splice(4, 1, "停止屏幕共享", "识屏设置");
  await expect.poll(names).toEqual(shared);
});
