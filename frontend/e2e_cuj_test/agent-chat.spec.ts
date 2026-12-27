import { expect, test, type Page } from "@playwright/test";

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("shinsekai-onboarding-seen", "true");
    localStorage.setItem("shinsekai-feature-highlights-seen", "999.0.0");
  });
  await page.route("https://api.github.com/repos/RachelForster/Shinsekai", (route) =>
    route.fulfill({ json: { stargazers_count: 12 } }),
  );
});

function assistant(page: Page) {
  const drawer = page.getByRole("dialog", { name: "智能助手", exact: true });
  return {
    composer: drawer.getByRole("textbox", { name: "消息", exact: true }),
    drawer,
    newSession: drawer.getByRole("button", { name: "新建会话", exact: true }),
    send: drawer.getByRole("button", { name: "发送", exact: true }),
    session: (number: number) => drawer.getByRole("tab", { name: `会话 ${number}`, exact: true }),
    turns: drawer.getByRole("log", { name: "助手聊天记录" }).getByRole("article"),
  };
}

/** The phone's settings hub is the only way in; mobile-navigation.spec.ts checks that the wide sidebar has none. */
async function openFromHub(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/settings/more");
  const entry = page.getByRole("button", { name: "智能助手", exact: true });
  await entry.click({ timeout: 60_000 });
  await expect(assistant(page).drawer).toBeVisible();
  return entry;
}

async function expectInsideScreen(page: Page) {
  const { height, width } = page.viewportSize()!;
  const bounds = (await assistant(page).drawer.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(height + 1);
}

test("assistant sessions keep their own chat and draft, on the phone and in a wide window", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const entry = await openFromHub(page);
  const { composer, drawer, newSession, send, session, turns } = assistant(page);
  const question = turns.locator(".agent-message--user");
  const answer = turns.locator(".agent-message--assistant");

  await newSession.click();
  await expect(session(1)).toHaveAttribute("aria-selected", "true");
  await expect(send).toBeDisabled();
  await composer.fill("解释 Agent 与角色的区别");
  await send.click();
  await expect(turns).toHaveCount(1);
  await expect(question).toContainText("解释 Agent 与角色的区别");
  await expect(answer.getByText("已完成", { exact: true })).toBeInViewport();
  await expect(answer.getByText("浏览器预览")).toBeInViewport();

  await newSession.click();
  await expect(session(2)).toHaveAttribute("aria-selected", "true");
  await expect(turns).toHaveCount(0);
  await composer.fill("保留第二个会话的草稿");
  await session(1).click();
  await expect(composer).toHaveValue("");
  await expect(question).toContainText("解释 Agent 与角色的区别");
  await expectInsideScreen(page);
  await page.screenshot({ path: testInfo.outputPath("assistant-390.png") });

  await drawer.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(entry).toBeFocused();
  await entry.click();
  await session(2).click();
  await expect(composer).toHaveValue("保留第二个会话的草稿");

  // The hub gives way to the wide layout, and the open assistant stays with everything in it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator(".api-page")).toBeVisible();
  await expect(composer).toHaveValue("保留第二个会话的草稿");
  await expectInsideScreen(page);
  await send.click();
  await expect(question).toContainText("保留第二个会话的草稿");
  await expect(answer.getByText("浏览器预览")).toBeInViewport();
  await expect(composer).toHaveValue("");
  await page.screenshot({ path: testInfo.outputPath("assistant-1280.png") });
  await session(1).click();
  await expect(question).toContainText("解释 Agent 与角色的区别");
  expect(errors).toEqual([]);
});

test("the answer can be read with the phone on its side", async ({ page }) => {
  await openFromHub(page);
  const { composer, newSession, send, turns } = assistant(page);
  await newSession.click();
  await composer.fill("你好");
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(send).toBeInViewport({ ratio: 1 });
  await send.click();
  await expect(turns.locator(".agent-message--assistant").getByText("浏览器预览")).toBeInViewport();
});
