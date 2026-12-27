import { expect, test, type Locator, type Page } from "@playwright/test";

import { goToRoute, openControlledApp } from "./controlledApp";

test.setTimeout(90_000);

interface Screen {
  /** The name of the phone's main button above the bottom edge; left out for a screen without one. */
  mainButton?: string;
  /** An empty list: its main button is all there is to tap. */
  nothingElse?: boolean;
  /** A further step into the screen, for one that is reached by tapping something. */
  open?: (page: Page) => Promise<void>;
  /** Something that is there once the screen has its data. */
  ready: (page: Page) => Locator;
  route: string;
}

const pane = (page: Page) => page.locator(".content-outlet");
/** The name of an item, wherever the layout shows it: on a card, or in the picker of the wide page. */
const shownText = (page: Page, text: string) => pane(page).getByText(text).filter({ visible: true }).first();

const SETTINGS_SCREENS: Screen[] = [
  {
    mainButton: "新建聊天",
    nothingElse: true,
    ready: (page) => page.getByRole("heading", { name: /^(请新建聊天喵|还没有连上 AI)$/ }),
    route: "/settings/templates",
  },
  { mainButton: "添加角色", ready: (page) => shownText(page, "Nanami"), route: "/settings/characters" },
  { mainButton: "添加背景", ready: (page) => shownText(page, "默认房间"), route: "/settings/backgrounds" },
  { mainButton: "添加特效", ready: (page) => shownText(page, "默认特效"), route: "/settings/effects" },
  { mainButton: "保存", ready: (page) => page.locator("#api-llm"), route: "/settings/api" },
  { mainButton: "保存", ready: (page) => page.locator("#system-agent-folders"), route: "/settings/system" },
  {
    mainButton: "导入主题",
    ready: (page) => page.getByRole("button", { exact: true, name: "应用" }).last(),
    route: "/settings/system/chat-themes",
  },
  {
    mainButton: "保存",
    // The theme's own preview is drawn last, once the theme has been read.
    ready: (page) => page.locator(".chat-theme-customizer-page .input-layer__input"),
    route: "/settings/system/chat-themes/customize",
  },
  {
    mainButton: "提交插件",
    ready: (page) => page.getByRole("button", { exact: true, name: "卸载" }).first(),
    route: "/settings/plugins",
  },
  { ready: (page) => page.locator(".tools-page .tool-gallery"), route: "/settings/tools" },
  { ready: (page) => page.locator(".music-cover-page textarea").last(), route: "/settings/music-cover" },
  { mainButton: "刷新", ready: (page) => page.locator(".logs-code__main").first(), route: "/settings/logs" },
  { ready: (page) => page.getByRole("button", { exact: true, name: "下一步" }), route: "/settings/onboarding" },
];

/** Screens that only the phone has: the settings hub, and one item of each list. */
const PHONE_SCREENS: Screen[] = [
  { ready: (page) => page.locator(".settings-hub"), route: "/settings/more" },
  {
    open: (page) => page.getByRole("button", { exact: true, name: "新建聊天" }).click(),
    ready: (page) => page.getByRole("button", { exact: true, name: "下一步" }),
    route: "/settings/templates",
  },
  {
    open: (page) => page.getByRole("button", { name: /Nanami/ }).click(),
    ready: (page) => page.getByRole("textbox").first(),
    route: "/settings/characters",
  },
  {
    mainButton: "上传背景",
    open: (page) => page.getByRole("button", { name: /默认房间/ }).click(),
    ready: (page) => page.locator(".background-images-section"),
    route: "/settings/backgrounds",
  },
  {
    open: (page) => page.getByRole("button", { name: /默认特效/ }).click(),
    ready: (page) => page.getByRole("button", { exact: true, name: "删除选中音频" }),
    route: "/settings/effects",
  },
];

/** Opens the screen in the running app, with its data loaded and every folded part unfolded. */
async function openScreen(page: Page, { open, ready, route }: Screen) {
  await goToRoute(page, route);
  await expect(page.locator(".route-loading")).toHaveCount(0);
  await open?.(page);
  await expect(ready(page)).toBeVisible();
  await pane(page).evaluate(async (element) => {
    element.querySelectorAll("details").forEach((part) => {
      part.open = true;
    });
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

interface Layout {
  controls: number;
  /** Controls that reach past the left or right edge of the window, and how far. */
  cutOff: string[];
  documentWidth: number;
  /** How much wider the page is than the area it is shown in. */
  panePansBy: number;
}

/** Measures against the size the test asked for: a phone reports a wider window when the page overflows. */
async function measure(page: Page): Promise<Layout> {
  const width = page.viewportSize()!.width;
  return page.evaluate((windowWidth) => {
    const area = document.querySelector<HTMLElement>(".content-outlet")!;
    const sidewaysScroller = (control: Element) => {
      for (let parent = control.parentElement; parent && parent !== area; parent = parent.parentElement) {
        const scrolls = ["auto", "scroll"].includes(getComputedStyle(parent).overflowX);
        if (scrolls && parent.scrollWidth > parent.clientWidth + 1) return parent;
      }
      return null;
    };
    const cutOff = new Set<string>();
    let controls = 0;
    for (const control of document.querySelectorAll("button, a[href], input, select, textarea, summary")) {
      const own = control.getBoundingClientRect();
      // Native inputs behind a drawn control are a pixel large.
      if (own.width < 4 || own.height < 4) continue;
      if (!control.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      controls += 1;
      // What a strip of chips scrolls out of sight is meant to be there; the strip itself has to fit.
      const box = sidewaysScroller(control)?.getBoundingClientRect() ?? own;
      if (box.left < -1 || box.right > windowWidth + 1) {
        const name = control.getAttribute("aria-label") || control.textContent?.trim() || control.className;
        cutOff.add(`${control.tagName} "${name.slice(0, 30)}" ${Math.round(box.left)}..${Math.round(box.right)}`);
      }
    }
    return {
      controls,
      cutOff: [...cutOff],
      documentWidth: document.documentElement.scrollWidth,
      panePansBy: Math.max(0, area.scrollWidth - area.clientWidth),
    };
  }, width);
}

/** Why a finger would not hit this element right now, or "" when it would. */
async function tapProblem(target: Locator): Promise<string> {
  const { height, width } = target.page().viewportSize()!;
  return target.evaluate(
    (element, size) => {
      const { bottom, left, right, top } = element.getBoundingClientRect();
      const place = `${Math.round(left)}..${Math.round(right)} x ${Math.round(top)}..${Math.round(bottom)}`;
      if (right - left < 1 || bottom - top < 1) return "has no size";
      if (left < -1 || right > size.width + 1 || top < -1 || bottom > size.height + 1) return `off screen: ${place}`;
      for (const share of [0.25, 0.5, 0.75]) {
        const hit = document.elementFromPoint(left + (right - left) * share, (top + bottom) / 2);
        if (!hit || !element.contains(hit)) return `covered at ${place} by ${hit?.tagName}.${hit?.className}`;
      }
      return "";
    },
    { height, width },
  );
}

async function expectTappable(target: Locator, name: string) {
  await expect.poll(() => tapProblem(target), { message: `${name} can be tapped` }).toBe("");
}

/** Scrolls the page to its end; says what is wrong unless its lowest control then lies clear of the bars. */
async function lowestControlProblem(page: Page): Promise<string> {
  const lowest = await pane(page).evaluateHandle(async (area) => {
    area.scrollTo({ behavior: "instant", top: area.scrollHeight });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pinned = (control: Element) => {
      for (let part: Element | null = control; part && part !== area; part = part.parentElement) {
        if (["fixed", "sticky"].includes(getComputedStyle(part).position)) return true;
      }
      return false;
    };
    return [...area.querySelectorAll("button, a[href], input, select, textarea, summary")]
      .filter((control) => control.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .filter((control) => control.getBoundingClientRect().height >= 20 && !pinned(control))
      .sort((one, other) => one.getBoundingClientRect().bottom - other.getBoundingClientRect().bottom)
      .at(-1);
  });
  const control = lowest.asElement();
  if (!control) return "no control found";
  return control.evaluate((element) => {
    const { bottom, left, right, top } = element.getBoundingClientRect();
    const hit = document.elementFromPoint((left + right) / 2, bottom - 4);
    if (hit && element.contains(hit)) return "";
    return `"${element.textContent?.trim().slice(0, 30)}" ${Math.round(top)}..${Math.round(bottom)} is under ${hit?.className}`;
  });
}

for (const viewport of [
  { height: 844, width: 390 },
  { height: 640, width: 360 },
]) {
  test.describe(`CUJ: responsive visual coverage at ${viewport.width}x${viewport.height}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport });

    test("every settings screen fits the phone from edge to edge", async ({ page }) => {
      await openControlledApp(page, "/settings/more");
      for (const screen of [...SETTINGS_SCREENS, ...PHONE_SCREENS]) {
        const name = `${screen.route}${screen.open ? " (one item)" : ""}`;
        await test.step(name, async () => {
          await openScreen(page, screen);
          const layout = await measure(page);
          expect.soft(layout.controls, `${name}: controls found`).toBeGreaterThan(3);
          expect.soft(layout.documentWidth, `${name}: document width`).toBeLessThanOrEqual(viewport.width);
          // The phone hides what sticks out at the side, so anything wider than its area is lost.
          expect.soft(layout.panePansBy, `${name}: page wider than its area by`).toBeLessThanOrEqual(1);
          expect.soft(layout.cutOff, `${name}: controls cut off`).toEqual([]);
        });
      }
    });

    test("the bars of every settings screen can be tapped and cover nothing at its end", async ({ page }) => {
      await openControlledApp(page, "/settings/more");
      for (const screen of [...SETTINGS_SCREENS, ...PHONE_SCREENS]) {
        const name = `${screen.route}${screen.open ? " (one item)" : ""}`;
        await test.step(name, async () => {
          await openScreen(page, screen);
          const back = page.locator(".m3-top-app-bar__back");
          const tabs = page.getByRole("navigation", { name: "移动端底部导航" }).getByRole("link");
          // A screen has the tabs or, one step further in, a back arrow.
          await expect(back.or(tabs.first())).toBeVisible();
          const bars = (await back.isVisible()) ? [back] : await tabs.all();
          expect(bars.length).toBe((await back.isVisible()) ? 1 : 4);
          // The page's own save or add button is hidden on the phone, so this one is the only way.
          const mainButton = page.locator(".mobile-primary-action");
          if (screen.mainButton) {
            await expect(mainButton).toHaveAccessibleName(screen.mainButton);
            bars.push(mainButton);
          } else {
            await expect(mainButton).toHaveCount(0);
          }
          for (const button of bars) {
            const label = (await button.getAttribute("aria-label")) || (await button.textContent());
            await expectTappable(button, `${name}: ${label}`);
          }
          await expect
            .poll(() => lowestControlProblem(page), { message: `${name}: lowest control` })
            .toBe(screen.nothingElse ? "no control found" : "");
        });
      }
    });

    test("the chat stage keeps the line, the choices, the message and its icons in reach", async ({ page }) => {
      await openControlledApp(page, "/chat");
      const line = page.locator(".dialog-layer__text");
      const choices = page.getByRole("list", { name: "对话选项" }).getByRole("button");
      const message = page.getByRole("textbox", { name: "输入对白" });
      const send = page.getByRole("button", { exact: true, name: "发送" });
      const icons = page.getByRole("toolbar", { name: "聊天舞台操作" }).getByRole("button");
      const more = page.getByRole("button", { exact: true, name: "更多" });
      await expect(line).toContainText("进入状态机。");
      await expect(choices).toHaveText(["继续", "查看历史", "切换角色"]);
      await expect(icons).toHaveCount(6);

      const expectDockInReach = async (moment: string) => {
        await expectTappable(page.getByRole("button", { exact: true, name: "返回" }), `${moment}: 返回`);
        await expectTappable(message, `${moment}: message`);
        await expectTappable(send, `${moment}: 发送`);
        for (const icon of await icons.all()) {
          await expectTappable(icon, `${moment}: ${await icon.getAttribute("aria-label")}`);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      };

      await expectDockInReach("at first");
      await expectTappable(line, "the line");
      for (const choice of await choices.all()) await expectTappable(choice, (await choice.textContent()) ?? "");
      // From top to bottom, without one lying on another: choices, line, message, icons.
      const boxes = await Promise.all(
        [choices.last(), page.locator(".dialog-layer"), message, icons.first()].map((part) => part.boundingBox()),
      );
      boxes.slice(1).forEach((box, index) => {
        expect(box!.y).toBeGreaterThanOrEqual(boxes[index]!.y + boxes[index]!.height - 1);
      });

      // A long message makes the field grow, and the drawer takes the lower part of the screen.
      await message.fill(
        "今天天气很好，我们一起去海边散步吧，然后再去那家新开的店喝咖啡，好不好？顺便把上次没看完的书也带上。",
      );
      await expect(send).toBeEnabled();
      await expectDockInReach("long message");
      await more.click();
      const drawer = page.getByRole("dialog", { name: "更多操作" });
      await expect(drawer).toHaveAttribute("data-state", "open");
      await expectDockInReach("drawer open");
      const tiles = drawer.getByRole("button");
      expect(await tiles.count()).toBeGreaterThan(8);
      // The first page is on the screen; the last button is a swipe away.
      for (const tile of (await tiles.all()).slice(0, 8)) await expectTappable(tile, (await tile.textContent()) ?? "");
      const endChat = drawer.getByRole("button", { exact: true, name: "结束聊天" });
      await endChat.scrollIntoViewIfNeeded();
      await expectTappable(endChat, "结束聊天");
      for (const choice of await choices.all()) {
        // The least room there is: the choices scroll in what is left above the line.
        await choice.scrollIntoViewIfNeeded();
        await expectTappable(choice, `drawer open: ${await choice.textContent()}`);
      }

      await more.click();
      await expect(drawer).toBeHidden();
      await send.tap();
      await expect(line).toContainText("今天天气很好");
      await expect(message).toHaveValue("");
      await message.fill("再见");
      await expectDockInReach("after sending");
      await expectTappable(line, "the line after sending");
    });
  });
}

test.describe("CUJ: responsive visual coverage at 900x900", () => {
  test.use({ viewport: { height: 900, width: 900 } });

  test("no control of a settings page is cut off beside the sidebar", async ({ page }) => {
    await openControlledApp(page, "/settings/api");
    await expect(page.locator("aside.sidebar")).toBeVisible();
    for (const screen of SETTINGS_SCREENS) {
      await test.step(screen.route, async () => {
        await openScreen(page, screen);
        const layout = await measure(page);
        expect.soft(layout.controls, `${screen.route}: controls found`).toBeGreaterThan(12);
        expect.soft(layout.documentWidth, `${screen.route}: document width`).toBeLessThanOrEqual(900);
        expect.soft(layout.cutOff, `${screen.route}: controls cut off`).toEqual([]);
      });
    }
  });

  test("no settings page has to be scrolled sideways", async ({ page }) => {
    await openControlledApp(page, "/settings/api");
    for (const screen of SETTINGS_SCREENS) {
      await test.step(screen.route, async () => {
        await openScreen(page, screen);
        const { panePansBy } = await measure(page);
        expect.soft(panePansBy, `${screen.route}: page wider than its area by`).toBeLessThanOrEqual(1);
      });
    }
  });
});
