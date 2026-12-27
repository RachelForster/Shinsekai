import { expect, test, type Page } from "@playwright/test";

import { goToRoute, openControlledApp } from "./controlledApp";

declare global {
  interface Window {
    /** What the Android app knows: whether the page wants the back key, and who gets it. */
    CUJ_BACK_KEY: { listeners: Set<() => void>; wanted: boolean };
  }
}

test.setTimeout(90_000);

const TABS = ["聊天", "角色", "素材", "设置"];

const tabBar = (page: Page) => page.getByRole("navigation", { name: "移动端底部导航" });
const tab = (page: Page, name: string) => tabBar(page).getByRole("link", { exact: true, name });
const topBar = (page: Page) => page.locator(".m3-top-app-bar");
const backArrow = (page: Page) => page.locator(".m3-top-app-bar__back");
const hubRow = (page: Page, name: RegExp) => page.locator(".settings-hub").getByRole("link", { name });

async function expectTitle(page: Page, title: string) {
  await expect(topBar(page).getByRole("heading", { exact: true, level: 1, name: title })).toBeVisible();
}

/** All four tabs are on the screen and only this one is marked as the current page. */
async function expectCurrentTab(page: Page, name: string) {
  await expect(tabBar(page)).toBeVisible();
  await expect(tabBar(page).getByRole("link")).toHaveText(TABS);
  await expect(tabBar(page).locator('[aria-current="page"]')).toHaveText([name]);
}

async function expectHub(page: Page) {
  await expect(page).toHaveURL(/#\/settings\/more$/);
  await expectTitle(page, "设置");
  await expect(page.locator(".settings-hub")).toBeVisible();
  await expectCurrentTab(page, "设置");
}

/** How far below the top of the page area a section starts. */
async function sectionOffset(page: Page, id: string) {
  const pane = await page.locator(".content-outlet").boundingBox();
  const section = await page.locator(`#${id}`).boundingBox();
  return pane && section ? section.y - pane.y : Number.NaN;
}

/**
 * Stands in for the Android app: its back key goes to the page's listener when there is one, and otherwise
 * back in the history. Everything else, the app's own handling included, is the real thing.
 */
async function installSystemBackKey(page: Page) {
  await page.addInitScript(() => {
    window.CUJ_BACK_KEY = { listeners: new Set(), wanted: false };
    Object.assign(window, {
      ShinsekaiAndroid: {
        isAvailable: () => true,
        isP2pKeepaliveRunning: () => false,
        setP2pKeepalive: () => undefined,
        setPageClosesOnBack: (wanted: boolean) => {
          window.CUJ_BACK_KEY.wanted = wanted;
        },
        showFloatingNow: () => false,
        updateFloatingState: () => undefined,
      },
    });
  });
  await page.route(/@tauri-apps_api_app\.js/, (route) =>
    route.fulfill({
      body: `export async function onBackButtonPress(listener) {
        // As in the app, each registration stands for itself, even with the same function in it.
        const { listeners } = window.CUJ_BACK_KEY;
        const registration = () => listener();
        listeners.add(registration);
        return {
          async unregister() {
            listeners.delete(registration);
          },
        };
      }`,
      contentType: "text/javascript; charset=utf-8",
    }),
  );
}

async function pressSystemBack(page: Page) {
  // The app asks for the key and gives it back a moment later.
  await page.waitForFunction(() => window.CUJ_BACK_KEY.listeners.size === (window.CUJ_BACK_KEY.wanted ? 1 : 0));
  await page.evaluate(() => {
    const { listeners } = window.CUJ_BACK_KEY;
    if (listeners.size) listeners.forEach((listener) => listener());
    else window.history.back();
  });
}

test.describe("CUJ: phone navigation", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("each of the four tabs opens its screen and is the only current one", async ({ page }) => {
    await openControlledApp(page, "/settings/templates");
    await expectTitle(page, "聊天");
    await expectCurrentTab(page, "聊天");

    await tab(page, "角色").click();
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expectTitle(page, "角色");
    await expect(page.getByRole("list", { name: "角色" }).getByRole("button", { name: /Nanami/ })).toBeVisible();
    await expectCurrentTab(page, "角色");

    // Backgrounds, effects and chat themes share one tab.
    await tab(page, "素材").click();
    await expect(page.getByRole("button", { name: /默认房间/ })).toBeVisible();
    const kinds = page.getByRole("navigation", { name: "素材类型" });
    for (const [kind, url, content] of [
      ["特效", /#\/settings\/effects$/, page.getByRole("button", { name: /默认特效/ })],
      ["主题", /#\/settings\/system\/chat-themes$/, page.locator(".chat-theme-management-page__content")],
      ["背景", /#\/settings\/backgrounds$/, page.getByRole("button", { name: /默认房间/ })],
    ] as const) {
      await kinds.getByRole("link", { exact: true, name: kind }).click();
      await expect(page).toHaveURL(url);
      await expect(content).toBeVisible();
      await expect(kinds.locator('[aria-current="page"]')).toHaveText([kind]);
      await expectTitle(page, "素材");
      await expectCurrentTab(page, "素材");
    }

    await tab(page, "设置").click();
    await expectHub(page);

    await tab(page, "聊天").click();
    await expect(page).toHaveURL(/#\/settings\/templates$/);
    await expectTitle(page, "聊天");
    await expectCurrentTab(page, "聊天");
  });

  test("a screen behind a tab has a back arrow in place of the tabs", async ({ page }) => {
    await openControlledApp(page, "/settings/templates");
    for (const { back, name, open } of [
      { back: "聊天", name: "聊天", open: page.getByRole("button", { exact: true, name: "新建聊天" }) },
      { back: "角色", name: "角色", open: page.getByRole("button", { name: /Nanami/ }) },
      { back: "背景", name: "素材", open: page.getByRole("button", { name: /默认房间/ }) },
    ]) {
      await test.step(name, async () => {
        await tab(page, name).click();
        await expectCurrentTab(page, name);
        const listUrl = page.url();
        await open.click();
        await expect(tabBar(page)).toBeHidden();
        await expect(page).not.toHaveURL(listUrl);
        await expect(backArrow(page)).toHaveAccessibleName(back);
        await backArrow(page).click();
        await expectTitle(page, name);
        await expect(open).toBeVisible();
        await expectCurrentTab(page, name);
      });
    }
  });

  test("the settings hub leads to every settings page, and the back arrow returns to it", async ({ page }) => {
    await openControlledApp(page, "/settings/more");
    await expectHub(page);

    for (const { path, row, section, shows, title } of [
      { path: "api", row: /^对话模型/, section: "api-llm", shows: ".api-page", title: "AI 服务" },
      { path: "api", row: /^语音合成/, section: "api-tts", shows: ".api-page", title: "AI 服务" },
      { path: "api", row: /^语音识别/, section: "api-asr", shows: ".api-page", title: "AI 服务" },
      { path: "api", row: /^画图/, section: "api-t2i", shows: ".api-page", title: "AI 服务" },
      { path: "api", row: /^全部 AI 设置$/, shows: ".api-page", title: "AI 服务" },
      { path: "system", row: /^程序设置$/, shows: ".system-page", title: "程序设置" },
      { path: "system", row: /^任务助手$/, section: "system-agent-folders", shows: ".system-page", title: "程序设置" },
      { path: "plugins", row: /^插件$/, shows: ".plugin-page", title: "插件管理" },
      { path: "tools", row: /^实用工具$/, shows: ".tools-page", title: "实用工具" },
      { path: "music-cover", row: /^音乐翻唱$/, shows: ".music-cover-page", title: "音乐翻唱" },
      { path: "logs", row: /^运行日志$/, shows: ".logs-page", title: "运行日志" },
      { path: "onboarding", row: /^新手引导$/, shows: ".guided-flow-mobile__body", title: "新手引导" },
    ]) {
      await test.step(`${row.source} opens ${path}`, async () => {
        await hubRow(page, row).click();
        await expect(page).toHaveURL(new RegExp(`#/settings/${path}${section ? `\\?section=${section}` : ""}$`));
        await expectTitle(page, title);
        await expect(page.locator(shows)).toBeVisible();
        await expect(tabBar(page)).toBeHidden();
        if (section) {
          // The row lands on its own section, not just on the page that holds it.
          await expect.poll(() => sectionOffset(page, section)).toBeLessThan(40);
          expect(await sectionOffset(page, section)).toBeGreaterThanOrEqual(0);
        }
        await expect(backArrow(page)).toHaveAccessibleName("设置");
        await backArrow(page).click();
        await expectHub(page);
      });
    }
  });

  test("the settings hub opens usage and the assistant over itself", async ({ page }) => {
    await openControlledApp(page, "/settings/more");
    const hub = page.locator(".settings-hub");

    await hub.getByRole("button", { exact: true, name: "用量" }).click();
    const usage = page.getByRole("dialog", { name: "实际用量与费用" });
    await expect(usage.getByText(/¥\d/).first()).toBeVisible();
    await usage.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(usage).toBeHidden();

    await hub.getByRole("button", { exact: true, name: "智能助手" }).click();
    const assistant = page.getByRole("dialog", { name: "智能助手" });
    await expect(assistant.getByRole("button", { name: "新建会话" })).toBeVisible();
    await assistant.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(assistant).toBeHidden();
    await expectHub(page);
  });

  test("the back arrow returns to the same place in the hub and leaves nothing to reopen", async ({ page }) => {
    await openControlledApp(page, "/settings/characters");
    await tab(page, "设置").click();
    await expectHub(page);
    const logs = hubRow(page, /^运行日志$/);
    await logs.click();
    await expect(page.locator(".logs-page")).toBeVisible();
    // A new page starts at its top.
    await expect.poll(() => page.locator(".content-outlet").evaluate((pane) => pane.scrollTop)).toBe(0);

    await backArrow(page).click();
    await expectHub(page);
    await expect(logs).toBeInViewport({ ratio: 1 });
    await expect(hubRow(page, /^对话模型/)).not.toBeInViewport();

    // Back again leads to the tab from before the hub, not to the logs just closed.
    await page.goBack();
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expectCurrentTab(page, "角色");
  });

  test("a settings page opened directly gives its place to the hub", async ({ page }) => {
    await openControlledApp(page, "/settings/characters");
    await expectCurrentTab(page, "角色");
    await goToRoute(page, "/settings/plugins");
    await expectTitle(page, "插件管理");

    await backArrow(page).click();
    await expectHub(page);
    await page.goBack();
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expectCurrentTab(page, "角色");
  });

  test("the browser's back button takes an open sheet away with its screen", async ({ page }) => {
    await openControlledApp(page, "/settings/characters");
    await tab(page, "设置").click();
    await page.getByRole("button", { name: /^语言/ }).click();
    await expect(page.getByRole("dialog", { name: "选择语言" })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectCurrentTab(page, "角色");
  });

  test("the system back key closes what is open first and goes back a screen after that", async ({ page }) => {
    await installSystemBackKey(page);
    await openControlledApp(page, "/settings/characters");
    await page.getByRole("button", { exact: true, name: "添加角色" }).click();
    const addSheet = page.getByRole("dialog", { name: "添加角色" });
    await expect(addSheet.getByRole("button", { name: /新建角色/ })).toBeVisible();
    await pressSystemBack(page);
    await expect(addSheet).toBeHidden();
    await expect(page).toHaveURL(/#\/settings\/characters$/);

    await tab(page, "设置").click();
    await expectHub(page);
    for (const [opener, dialog] of [
      [/^语言/, "选择语言"],
      [/^外观/, "外观"],
      [/^用量$/, "实际用量与费用"],
    ] as const) {
      await test.step(dialog, async () => {
        await page.locator(".settings-hub").getByRole("button", { name: opener }).click();
        await expect(page.getByRole("dialog", { exact: true, name: dialog })).toBeVisible();
        await pressSystemBack(page);
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expectHub(page);
      });
    }

    await hubRow(page, /^程序设置$/).click();
    await expect(page.locator(".system-page")).toBeVisible();
    await pressSystemBack(page);
    await expectHub(page);
    await pressSystemBack(page);
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expectCurrentTab(page, "角色");
  });

  test("the system back key closes the assistant before it leaves the settings hub", async ({ page }) => {
    await installSystemBackKey(page);
    await openControlledApp(page, "/settings/characters");
    await tab(page, "设置").click();
    await page.locator(".settings-hub").getByRole("button", { exact: true, name: "智能助手" }).click();
    const assistant = page.getByRole("dialog", { name: "智能助手" });
    await expect(assistant.getByRole("button", { exact: true, name: "关闭" })).toBeFocused();

    await pressSystemBack(page);
    await expect(assistant).toBeHidden();
    await expectHub(page);
  });

  test("the browser's back button closes the assistant and stays in the settings hub", async ({ page }) => {
    await openControlledApp(page, "/settings/characters");
    await tab(page, "设置").click();
    const opener = page.locator(".settings-hub").getByRole("button", { exact: true, name: "智能助手" });
    const assistant = page.getByRole("dialog", { name: "智能助手" });
    const close = assistant.getByRole("button", { exact: true, name: "关闭" });

    await opener.click();
    await expect(close).toBeFocused();
    await page.goBack();
    await expect(assistant).toBeHidden();
    await expectHub(page);
    await expect(opener).toBeFocused();

    // Closed with its own button, it leaves nothing to go back to: the tab from before comes next.
    await opener.click();
    await close.click();
    await expect(assistant).toBeHidden();
    await expectHub(page);
    await page.goBack();
    await expect(page).toHaveURL(/#\/settings\/characters$/);
    await expect(assistant).toBeHidden();
    await expectCurrentTab(page, "角色");
  });

  test("a page opened from the assistant takes its place", async ({ page }) => {
    await openControlledApp(page, "/settings/more");
    const assistant = page.getByRole("dialog", { name: "智能助手" });
    await page.locator(".settings-hub").getByRole("button", { exact: true, name: "智能助手" }).click();
    await assistant.getByRole("link", { exact: true, name: "AI 服务" }).click();
    await expect(assistant).toBeHidden();
    await expect(page).toHaveURL(/#\/settings\/api$/);
    await expectTitle(page, "AI 服务");

    await page.goBack();
    await expectHub(page);
    await expect(assistant).toBeHidden();
  });

  test("turning the phone keeps the assistant open", async ({ page }) => {
    await openControlledApp(page, "/settings/more");
    const assistant = page.getByRole("dialog", { name: "智能助手" });
    await page.locator(".settings-hub").getByRole("button", { exact: true, name: "智能助手" }).click();
    await expect(assistant).toBeVisible();

    // On its side the phone has the wide layout, where the AI services page stands in for the hub.
    await page.setViewportSize({ height: 390, width: 844 });
    await expect(page.locator(".api-page")).toBeVisible();
    await expect(assistant).toBeVisible();

    await assistant.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(assistant).toBeHidden();
    await expect(page).toHaveURL(/#\/settings\/api$/);
    await expect(page.locator(".api-page")).toBeVisible();
  });

  test("the system back key steps out of the chat stage one layer at a time", async ({ page }) => {
    await installSystemBackKey(page);
    await openControlledApp(page, "/settings/templates");
    await expectCurrentTab(page, "聊天");
    await goToRoute(page, "/chat");
    const more = page.getByRole("button", { exact: true, name: "更多" });
    const drawer = page.getByRole("dialog", { name: "更多操作" });

    await more.click();
    await expect(drawer).toBeVisible();
    await pressSystemBack(page);
    await expect(drawer).toBeHidden();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(page).toHaveURL(/#\/chat$/);

    await more.click();
    await drawer.getByRole("button", { exact: true, name: "聊天设置" }).click();
    const settings = page.locator(".mobile-stage-page").and(page.getByRole("dialog", { name: "聊天设置" }));
    await expect(settings).toBeVisible();
    await expect(drawer).toBeHidden();
    await pressSystemBack(page);
    await expect(settings).toBeHidden();
    await expect(page).toHaveURL(/#\/chat$/);
    await expect(page.getByRole("textbox", { name: "输入对白" })).toBeVisible();

    await pressSystemBack(page);
    await expect(page).toHaveURL(/#\/settings\/templates$/);
    await expectCurrentTab(page, "聊天");
  });

  test("the tabs make room for the keyboard while a text field has the focus", async ({ page }) => {
    await openControlledApp(page, "/settings/characters");
    const searchButton = page.getByRole("button", { exact: true, name: "搜索角色" });
    // A focused button brings up no keyboard.
    await searchButton.focus();
    await expectCurrentTab(page, "角色");

    await searchButton.click();
    const search = page.getByRole("searchbox", { name: "搜索角色" });
    await expect(search).toBeFocused();
    await expect(tabBar(page)).toBeHidden();
    await search.fill("没有这个人");
    await expect(page.getByText("没有找到“没有这个人”")).toBeVisible();
    await expect(tabBar(page)).toBeHidden();

    await page.getByText("换个名字再试试。").click();
    await expect(search).not.toBeFocused();
    await expectCurrentTab(page, "角色");
  });
});

test.describe("CUJ: wide navigation", () => {
  test.use({ viewport: { height: 900, width: 1280 } });

  test("the sidebar has no assistant entry, and the AI services page opens API usage", async ({ page }) => {
    await openControlledApp(page, "/settings/templates");
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar.getByRole("navigation", { name: "设置中心导航" }).getByRole("link")).toHaveText([
      "聊天",
      "角色管理",
      "背景素材",
      "特效管理",
      "AI 服务",
      "程序设置",
      "插件管理",
      "聊天主题",
      "新手引导",
      "运行日志",
    ]);
    await expect(sidebar.getByText("智能助手")).toHaveCount(0);
    await expect(sidebar.getByText("API 用量")).toHaveCount(0);
    await expect(tabBar(page)).toBeHidden();

    await sidebar.getByRole("link", { exact: true, name: "AI 服务" }).click();
    const opener = page.locator(".api-page__header").getByRole("button", { exact: true, name: "API 用量" });
    await opener.click();
    const usage = page.getByRole("dialog", { name: "实际用量与费用" });
    await expect(usage.getByRole("tab", { name: "今日" })).toHaveAttribute("aria-selected", "true");
    await expect(usage.locator("dt", { hasText: "合计" }).locator("xpath=following-sibling::dd[1]")).toHaveText(/¥\d/);

    await usage.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(usage).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page).toHaveURL(/#\/settings\/api$/);
  });

  test("the phone's settings hub gives way to the AI services page when the window grows", async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await openControlledApp(page, "/settings/more");
    await expectHub(page);

    await page.setViewportSize({ height: 900, width: 1280 });
    await expect(page).toHaveURL(/#\/settings\/api$/);
    await expect(page.locator(".api-page")).toBeVisible();
    await expect(page.locator(".settings-hub")).toHaveCount(0);
    await expect(page.locator("aside.sidebar").getByRole("link", { exact: true, name: "AI 服务" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(tabBar(page)).toBeHidden();
  });
});
