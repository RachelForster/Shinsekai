import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import {
  callCount,
  expectHeldCalls,
  failNextCall,
  goToRoute,
  holdCalls,
  openControlledApp,
  releaseCalls,
} from "./controlledApp";

declare global {
  interface Window {
    /** What the connection tests of a journey were made with. */
    CUJ_TESTED: unknown[];
  }
}

const KEY = "sk-cuj-not-a-real-key";
const ZHIPU = {
  apiKey: KEY,
  baseUrl: "https://open.bigmodel.cn/api/paas/v4",
  model: "glm-4-flash",
  provider: "智谱",
};
const DEEPSEEK = {
  apiKey: KEY,
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  provider: "Deepseek",
};
const SENTENCE = "晚上好，初次见面";

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.route("https://api.github.com/**", (route) => route.fulfill({ json: { stargazers_count: 12 } }));
});

/** The app as it starts, wherever that leads. What the browser remembers stays; the preview data begins anew. */
async function startApp(page: Page) {
  await page.goto("about:blank");
  await openControlledApp(page, "/");
}

/** The preview has no AI service to reach. With this one there is a service, it answers, and it notes the tests. */
async function letServiceAnswer(page: Page) {
  await page.evaluate(() => {
    type Ask = (...args: unknown[]) => Promise<unknown>;
    const { config } = (window as unknown as { __SHINSEKAI_IPC__: { config: Record<string, Ask> } }).__SHINSEKAI_IPC__;
    const answers = { fetchLlmModels: [{ id: "glm-4-flash", tags: [] }], testLlmConnection: undefined };
    for (const [method, answer] of Object.entries(answers)) {
      const ask = config[method];
      config[method] = (...args) =>
        ask(...args).catch((error: Error) => {
          if (!error.message.includes("Python bridge")) throw error;
          return answer;
        });
    }
    const test = config.testLlmConnection;
    window.CUJ_TESTED = [];
    config.testLlmConnection = (input) => {
      window.CUJ_TESTED.push(input);
      return test(input);
    };
  });
}

const tested = (page: Page) => page.evaluate(() => window.CUJ_TESTED);

function guideOf(page: Page) {
  const guide = page.locator(".guided-flow");
  return {
    apiKey: guide.getByLabel("API Key", { exact: true }),
    back: guide.getByRole("button", { name: "上一步", exact: true }),
    guide,
    next: guide.getByRole("button", { name: "下一步", exact: true }),
    position: guide.locator(".guided-flow__eyebrow"),
    say: guide.getByRole("textbox", { name: "第一句话" }),
    start: guide.getByRole("button", { name: "开始聊天" }),
    steps: guide.getByRole("navigation", { name: "三步开始聊天" }).getByRole("button"),
    testConnection: guide.getByRole("button", { name: "连通检测" }),
    title: (name: string) => guide.getByRole("heading", { name, exact: true }),
  };
}

/** Picks the recommended service, pastes the key and waits until both are saved. */
async function connect(page: Page) {
  const { apiKey, guide } = guideOf(page);
  await guide.getByText("智谱 GLM Flash", { exact: true }).click();
  await apiKey.fill(KEY);
  await expect(guide.getByText("已保存配置：智谱 · glm-4-flash")).toBeVisible();
}

/** The phone reaches another computer: all data is that computer's from now on, with a connection of its own. */
async function reachComputer(page: Page, apiKey: string) {
  await page.evaluate(async (key) => {
    const { config } = (window as unknown as { __SHINSEKAI_IPC__: ShinsekaiPlatform }).__SHINSEKAI_IPC__;
    const { api_config } = await config.get();
    await config.saveApi({
      ...api_config,
      llm_api_key: { ChatGPT: key },
      llm_base_url: "https://api.openai.com/v1",
      llm_base_urls: { ChatGPT: "https://api.openai.com/v1" },
      llm_model: { ChatGPT: "gpt-cuj" },
      llm_provider: "ChatGPT",
    });
    const { resetPlatformForModeSwitch } = await import("/src/shared/platform/platform.ts" as string);
    const { saveRemoteBridgeConfig } = await import("/src/shared/platform/runtimeTarget.ts" as string);
    saveRemoteBridgeConfig({ mode: "remote-pc", transportType: "lan", url: `${location.origin}/${key}` });
    // Until the app has the other data, a step that opens has nothing to show yet.
    const { get } = config;
    const loaded = new Promise<void>((resolve) => {
      config.get = async () => {
        config.get = get;
        const loadedConfig = await get();
        setTimeout(resolve, 100);
        return loadedConfig;
      };
    });
    resetPlatformForModeSwitch();
    await loaded;
  }, apiKey);
}

/** Service and keys as they are stored. */
const storedConnection = (page: Page) =>
  page.evaluate(async () => {
    const { config } = (window as unknown as { __SHINSEKAI_IPC__: ShinsekaiPlatform }).__SHINSEKAI_IPC__;
    const { llm_api_key, llm_provider } = (await config.get()).api_config;
    return { llm_api_key, llm_provider };
  });

const characterFile = (name: string) => ({ buffer: Buffer.from("cuj"), mimeType: "application/octet-stream", name });

test.describe("CUJ: the guide on a wide screen", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await startApp(page);
    await letServiceAnswer(page);
    await expect(guideOf(page).title("先连上一个 AI")).toBeVisible({ timeout: 60_000 });
  });

  test("leads a new user to the first chat in three steps, and does not come back", async ({ page }) => {
    // A new installation has nobody to talk to.
    await page.evaluate(() =>
      (
        window as unknown as { __SHINSEKAI_IPC__: { characters: { delete: (name: string) => Promise<void> } } }
      ).__SHINSEKAI_IPC__.characters.delete("Nanami"),
    );
    const { apiKey, guide, next, position, say, start, steps, testConnection, title } = guideOf(page);
    await expect(steps).toHaveText(["连上 AI", "选角色", "说第一句话"]);
    await expect(position).toHaveText("第 1 / 3 步");
    // A key belongs to a service, so the service comes first.
    await expect(apiKey).toBeDisabled();
    await connect(page);
    await testConnection.click();
    await expect(guide.getByText("连通检测通过")).toBeVisible();
    expect(await tested(page)).toEqual([ZHIPU]);

    await next.click();
    await expect(position).toHaveText("第 2 / 3 步");
    await expect(title("请来第一个角色")).toBeVisible();
    await guide.getByLabel("导入角色").setInputFiles(characterFile("newcomer.char"));
    await expect(title("第一次想和谁聊？")).toBeVisible();
    await expect(guide.getByRole("radio")).toHaveCount(1);
    await expect(guide.getByRole("radio", { name: "Imported 1" })).toBeChecked();

    await next.click();
    await expect(position).toHaveText("第 3 / 3 步");
    await expect(title("对Imported 1说第一句话")).toBeVisible();
    await say.fill(SENTENCE);
    await start.click();

    await expect(page).toHaveURL(/#\/chat$/);
    await expect(page.locator(".dialog-layer__text")).toContainText(`收到：${SENTENCE}`);
    await goToRoute(page, "/settings/templates");
    await expect(page.getByRole("heading", { name: /^当前正在聊天：/ })).toBeVisible();
    await expect(page.locator(".conversation-card")).toHaveCount(1);
    await expect(page.locator(".conversation-card__meta")).toContainText("Imported 1");

    await startApp(page);
    await expect(page).toHaveURL(/#\/settings\/templates$/, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "聊天", exact: true })).toBeVisible();
    await expect(guide).toHaveCount(0);
  });

  test("asks before going on without an AI, and lets nobody speak until there is one", async ({ page }) => {
    const { apiKey, guide, next, position, say, steps, testConnection, title } = guideOf(page);
    const question = page.getByRole("dialog", { name: "确定" });
    await next.click();
    await expect(question).toContainText("LLM 连接还没有保存");
    await question.getByRole("button", { name: "取消" }).click();
    await expect(question).toBeHidden();
    await expect(position).toHaveText("第 1 / 3 步");

    // A service without its key is not a connection yet.
    await guide.getByText("智谱 GLM Flash", { exact: true }).click();
    await expect(apiKey).toBeEnabled();
    await expect(testConnection).toBeDisabled();
    await next.click();
    await expect(question).toContainText("LLM 连接还没有保存");
    await question.getByRole("button", { name: "取消" }).click();
    await expect(title("先连上一个 AI")).toBeVisible();

    await steps.filter({ hasText: "说第一句话" }).click();
    await expect(title("还没有连上 AI")).toBeVisible();
    await expect(say).toHaveCount(0);
    await guide.getByRole("button", { name: "去连上 AI" }).click();
    await connect(page);
    await next.click();
    await expect(position).toHaveText("第 2 / 3 步");
    await next.click();
    await expect(title("对Nanami说第一句话")).toBeVisible();
    await expect(say).toBeEditable();
  });

  test("says why a connection test failed and keeps what was typed", async ({ page }) => {
    const { apiKey, guide, position, steps, testConnection } = guideOf(page);
    await connect(page);
    await failNextCall(page, "config.testLlmConnection", "服务拒绝了这把 Key");
    await testConnection.click();
    await expect(page.locator(".toast")).toContainText("服务拒绝了这把 Key");
    await expect(guide.getByText("连通检测通过")).toHaveCount(0);
    await expect(apiKey).toHaveValue(KEY);
    await expect(guide.getByRole("radio", { name: /智谱 GLM Flash/ })).toBeChecked();

    // While it is asked again nothing can change under it, and leaving asks first.
    await holdCalls(page, "config.testLlmConnection");
    await testConnection.click();
    await expectHeldCalls(page, "config.testLlmConnection");
    await expect(testConnection).toBeDisabled();
    await expect(apiKey).toBeDisabled();
    await steps.filter({ hasText: "选角色" }).click();
    await page.getByRole("dialog", { name: "确定" }).getByRole("button", { name: "取消" }).click();
    await expect(position).toHaveText("第 1 / 3 步");
    await releaseCalls(page, "config.testLlmConnection");
    await expect(guide.getByText("连通检测通过")).toBeVisible();
    await expect(apiKey).toHaveValue(KEY);

    // Another key has not been tested, and is the one that is tested next.
    await apiKey.fill(`${KEY}-2`);
    await expect(guide.getByText("连通检测通过")).toHaveCount(0);
    await testConnection.click();
    await expect(guide.getByText("连通检测通过")).toBeVisible();
    expect(await tested(page)).toEqual([ZHIPU, ZHIPU, { ...ZHIPU, apiKey: `${KEY}-2` }]);
  });

  test("tests the connection with one press right after the key was typed", async ({ page }) => {
    const { apiKey, guide, testConnection } = guideOf(page);
    await guide.getByText("智谱 GLM Flash", { exact: true }).click();
    // The list of models fails before the mouse button is let go.
    await failNextCall(page, "config.fetchLlmModels", "这个服务不列出模型");
    await apiKey.click();
    await apiKey.fill(KEY);
    await testConnection.click({ delay: 150 });
    await expect(guide.getByText("连通检测通过")).toBeVisible();
    await expect(guide.locator(".onboarding-field__error-help").first()).toContainText("这个服务不列出模型");
    expect(await tested(page)).toEqual([ZHIPU]);
  });

  test("keeps the service, the character and the sentence when going back", async ({ page }) => {
    const { apiKey, back, guide, next, position, say, steps, title } = guideOf(page);
    await connect(page);
    await next.click();
    await guide.getByLabel("导入角色").setInputFiles([characterFile("one.char"), characterFile("two.char")]);
    await expect(guide.getByRole("radio", { name: "Imported 1" })).toBeChecked();
    await guide.getByText("Imported 2", { exact: true }).click();
    await next.click();
    await expect(title("对Imported 2说第一句话")).toBeVisible();
    await say.fill(SENTENCE);

    await back.click();
    await expect(guide.getByRole("radio", { name: "Imported 2" })).toBeChecked();
    await back.click();
    await expect(position).toHaveText("第 1 / 3 步");
    await expect(guide.getByRole("radio", { name: /智谱 GLM Flash/ })).toBeChecked();
    await expect(apiKey).toHaveValue(KEY);
    await expect(guide.getByText("已保存配置：智谱 · glm-4-flash")).toBeVisible();

    await steps.filter({ hasText: "说第一句话" }).click();
    await expect(title("对Imported 2说第一句话")).toBeVisible();
    await expect(say).toHaveValue(SENTENCE);
    // The extras open in place of the last step and come back to it.
    await guide.getByRole("button", { name: "打开 背景" }).click();
    await expect(say).toHaveCount(0);
    await guide.getByRole("button", { name: "返回", exact: true }).click();
    await expect(say).toHaveValue(SENTENCE);
    // Whoever is picked here is picked in the step before as well.
    await guide.getByText("Nanami", { exact: true }).click();
    await expect(title("对Nanami说第一句话")).toBeVisible();
    await back.click();
    await expect(guide.getByRole("radio", { name: "Nanami" })).toBeChecked();
  });

  test("keeps a half-filled connection while another step is open", async ({ page }) => {
    const { apiKey, guide, steps, title } = guideOf(page);
    const own = guide.getByRole("radio", { name: /我用别的服务/ });
    await holdCalls(page, "config.fetchLlmModels");
    await guide.getByText("我用别的服务", { exact: true }).click();
    await guide.locator(".onboarding-field", { hasText: "服务商" }).getByRole("combobox").click();
    await page.getByRole("option", { name: "Deepseek" }).click();
    await apiKey.fill(KEY);
    await steps.filter({ hasText: "选角色" }).click();
    await expect(title("第一次想和谁聊？")).toBeVisible();
    await steps.filter({ hasText: "连上 AI" }).click();
    await expect(own).toBeChecked();
    await expect(apiKey).toHaveValue(KEY);
  });

  test("does not carry the connection of one device over to another", async ({ page }) => {
    const { apiKey, next, steps, title } = guideOf(page);
    await connect(page);
    await steps.filter({ hasText: "选角色" }).click();
    await expect(title("第一次想和谁聊？")).toBeVisible();
    await reachComputer(page, "sk-cuj-first-computer");
    await steps.filter({ hasText: "连上 AI" }).click();
    await expect(apiKey).toHaveValue("sk-cuj-first-computer");
    // Going on saves whatever the step still holds that is not stored.
    await next.click();
    await expect(title("第一次想和谁聊？")).toBeVisible();
    expect(await storedConnection(page)).toEqual({
      llm_api_key: { ChatGPT: "sk-cuj-first-computer" },
      llm_provider: "ChatGPT",
    });

    // The same while the step is open.
    await steps.filter({ hasText: "连上 AI" }).click();
    await expect(apiKey).toHaveValue("sk-cuj-first-computer");
    await reachComputer(page, "sk-cuj-second-computer");
    await expect(apiKey).toHaveValue("sk-cuj-second-computer");
    await next.click();
    await expect(title("第一次想和谁聊？")).toBeVisible();
    expect(await storedConnection(page)).toEqual({
      llm_api_key: { ChatGPT: "sk-cuj-second-computer" },
      llm_provider: "ChatGPT",
    });
  });

  test("keeps the sentence when the chat does not start", async ({ page }) => {
    const { next, say, start, title } = guideOf(page);
    await connect(page);
    await next.click();
    await expect(title("第一次想和谁聊？")).toBeVisible();
    await next.click();
    await say.fill(SENTENCE);
    await failNextCall(page, "chat.launch", "语音服务没有启动");
    await start.click();
    const starting = page.getByRole("dialog").filter({ hasText: "语音服务没有启动" });
    await expect(starting).toBeVisible();
    await starting.getByRole("button", { name: "关闭" }).last().click();
    await expect(starting).toBeHidden();
    await expect(page).toHaveURL(/#\/settings\/onboarding$/);
    await expect(say).toHaveValue(SENTENCE);

    await start.click();
    await expect(page).toHaveURL(/#\/chat$/);
    await expect(page.locator(".dialog-layer__text")).toContainText(SENTENCE);
    expect(await callCount(page, "chat.launch")).toBe(2);
  });

  test("opens at every start until it is skipped", async ({ page }) => {
    const { guide, title } = guideOf(page);
    await startApp(page);
    await expect(title("先连上一个 AI")).toBeVisible({ timeout: 60_000 });
    await guide.getByRole("button", { name: "跳过引导" }).click();
    await expect(page).toHaveURL(/#\/settings\/templates$/);
    await startApp(page);
    await expect(page).toHaveURL(/#\/settings\/templates$/, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "聊天", exact: true })).toBeVisible();
  });
});

test.describe("CUJ: the guide on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await startApp(page);
    await letServiceAnswer(page);
    await expect(page.getByRole("heading", { name: "连接 AI 服务" })).toBeVisible({ timeout: 60_000 });
  });

  const tap = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).tap();
  const progress = (page: Page) => page.getByRole("progressbar");
  const apiKey = (page: Page) => page.getByLabel("API Key", { exact: true });
  const model = (page: Page) => page.getByRole("combobox", { name: /^模型 ID/ });

  /** Fills in the connection and leaves the last field, as closing the keyboard does. */
  async function fillConnection(page: Page) {
    await model(page).fill("deepseek-chat");
    await apiKey(page).fill(KEY);
    await apiKey(page).blur();
    await expect(page.getByText("已保存配置：Deepseek · deepseek-chat")).toBeVisible();
    await expect(page.getByText("已获取 1 个可用模型")).toBeVisible();
  }

  test("changes the language of the page and keeps it", async ({ page }) => {
    await apiKey(page).fill(KEY);
    await tap(page, /^Language/);
    const sheet = page.getByRole("dialog", { name: "Language" });
    await expect(sheet.getByRole("button", { name: "简体中文" })).toHaveAttribute("aria-current", "true");
    await sheet.getByRole("button", { name: "日本語" }).tap();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("heading", { name: "AI サービスに接続" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Language/ })).toContainText("日本語");

    // A language that could not be saved is not shown as chosen.
    await failNextCall(page, "config.saveSystem", "disk is full");
    await tap(page, /^Language/);
    await sheet.getByRole("button", { name: "English" }).tap();
    await expect(page.locator(".toast")).toContainText("disk is full");
    await expect(page.getByRole("heading", { name: "AI サービスに接続" })).toBeVisible();

    await tap(page, /^Language/);
    await sheet.getByRole("button", { name: "English" }).tap();
    await expect(page.getByRole("heading", { name: "Connect an AI service" })).toBeVisible();
    await expect(page.getByLabel("API key", { exact: true })).toHaveValue(KEY);
    await goToRoute(page, "/settings/more");
    await expect(page.getByRole("button", { name: /^Language/ })).toContainText("English");
  });

  test("walks through its steps, back with the phone's button, and lists what is missing", async ({ page }) => {
    const question = page.getByRole("dialog", { name: "确定" });
    await expect(progress(page)).toHaveAttribute("aria-valuemax", "5");
    await tap(page, "下一步");
    await expect(question).toContainText("LLM 连接还没有保存");
    await question.getByRole("button", { name: "取消" }).tap();
    await expect(progress(page)).toHaveAttribute("aria-valuenow", "1");
    await tap(page, "下一步");
    await question.getByRole("button", { name: "确定" }).tap();
    await expect(page.getByRole("heading", { name: "常见插件" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "连接 AI 服务" })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "常见插件" })).toBeVisible();
    await tap(page, "下一步");
    await expect(page.getByRole("heading", { name: "添加角色" })).toBeVisible();
    await tap(page, "下一步");
    await expect(page.getByRole("heading", { name: "添加背景" })).toBeVisible();
    await tap(page, "下一步");
    await expect(page.getByRole("heading", { name: "还差 1 项就能聊天" })).toBeVisible();

    // The missing item leads to its step, and from there back to the list.
    await tap(page, /连接 AI 服务.*待完成/);
    await expect(progress(page)).toHaveAttribute("aria-valuenow", "1");
    await fillConnection(page);
    await tap(page, "回到清单");
    await expect(page.getByRole("heading", { name: "都准备好了" })).toBeVisible();
    await expect(page.getByRole("button", { name: /连接 AI 服务/ })).toContainText("Deepseek · deepseek-chat");
    await tap(page, "去聊天");
    await expect(page).toHaveURL(/#\/settings\/templates$/);
    await expect(page.getByRole("button", { name: "新建聊天" })).toBeVisible();
    await startApp(page);
    await expect(page).toHaveURL(/#\/settings\/templates$/, { timeout: 60_000 });
  });

  test("says why a connection test failed and keeps what was typed", async ({ page }) => {
    await fillConnection(page);
    await failNextCall(page, "config.testLlmConnection", "服务拒绝了这把 Key");
    await tap(page, "连通检测");
    await expect(page.locator(".toast")).toContainText("服务拒绝了这把 Key");
    await expect(page.locator(".onboarding-status-chip", { hasText: "连通检测通过" })).toHaveCount(0);
    await expect(apiKey(page)).toHaveValue(KEY);
    await expect(model(page)).toHaveValue("deepseek-chat");

    await tap(page, "连通检测");
    await expect(page.locator(".onboarding-status-chip", { hasText: "连通检测通过" })).toBeVisible();
    expect(await tested(page)).toEqual([DEEPSEEK, DEEPSEEK]);
    await tap(page, "下一步");
    await expect(progress(page)).toHaveAttribute("aria-valuenow", "2");
    await tap(page, "上一步");
    await expect(apiKey(page)).toHaveValue(KEY);
    await expect(model(page)).toHaveValue("deepseek-chat");
  });

  test("tests the connection with one tap right after the key was typed", async ({ page }) => {
    // Leaving the key field asks for the list of models, which takes a service longer than a tap.
    await holdCalls(page, "config.fetchLlmModels");
    await model(page).fill("deepseek-chat");
    await apiKey(page).tap();
    await apiKey(page).fill(KEY);
    await tap(page, "连通检测");
    await expect(page.locator(".onboarding-status-chip", { hasText: "连通检测通过" })).toBeVisible();
    expect(await tested(page)).toEqual([DEEPSEEK]);
  });
});
