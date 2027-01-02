import { expect, test, type Page } from "@playwright/test";

import { callCount, failNextCall, goToRoute, openControlledApp } from "./controlledApp";

interface CujTask {
  id: string;
  message: string;
  phase: string;
  progress: number;
  status: string;
}

/** The parts of the app's platform that these journeys replace or read. */
interface CujPlatform {
  chat: { command: (command: { type: string }) => Promise<unknown> };
  config: { get: () => Promise<{ api_config: Record<string, unknown>; system_config: Record<string, unknown> }> };
  plugins: { install: (input: unknown, options?: { onTaskUpdate?: (task: CujTask) => void }) => Promise<unknown> };
}

declare global {
  interface Window {
    CUJ_BROKEN: Record<string, string>;
    CUJ_GIVE_UP: () => void;
  }
}

test.setTimeout(90_000);

/** This call fails from the start of the app on, every time, until `repair`. */
async function breakFromStart(page: Page, name: string, message: string) {
  await page.addInitScript(
    ([call, text]) => {
      const broken: Record<string, string> = (window.CUJ_BROKEN = { [call]: text });
      let controls: Window["CUJ_CONTROLS"];
      Object.defineProperty(window, "CUJ_CONTROLS", {
        get: () => controls,
        set: (value: Window["CUJ_CONTROLS"]) => {
          controls = value;
          controls.failures = new Proxy(controls.failures, {
            get: (failures, key: string) => broken[key] ?? failures[key],
          });
        },
      });
    },
    [name, message] as const,
  );
}

async function repair(page: Page, name: string) {
  await page.evaluate((call) => {
    delete window.CUJ_BROKEN[call];
  }, name);
}

/** What the app has really stored, whatever the form shows. */
async function storedConfig(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { __SHINSEKAI_IPC__: CujPlatform }).__SHINSEKAI_IPC__.config.get().then((config) => ({
      api: config.api_config,
      system: config.system_config,
    })),
  );
}

/** The next command of that kind waits, and fails when `CUJ_GIVE_UP` is called. */
async function breakNextCommand(page: Page, type: string) {
  await page.evaluate((kind) => {
    const { chat } = (window as unknown as { __SHINSEKAI_IPC__: CujPlatform }).__SHINSEKAI_IPC__;
    const command = chat.command;
    chat.command = (input) => {
      if (input.type !== kind) return command(input);
      chat.command = command;
      return new Promise((_resolve, reject) => {
        window.CUJ_GIVE_UP = () => reject(new Error("聊天服务没有回应"));
      });
    };
  }, type);
}

function toast(page: Page, title: string) {
  return page.locator(".toast").filter({ has: page.getByText(title, { exact: true }) });
}

function saveButton(page: Page) {
  return page.locator(".page__actions").getByRole("button", { exact: true, name: "保存" });
}

function llmForm(page: Page) {
  return {
    address: page.getByRole("textbox", { name: "LLM API 基础网址" }),
    key: page.getByRole("textbox", { name: "LLM API Key" }),
    model: page.getByRole("combobox", { name: /^模型 ID/ }),
  };
}

test.describe("CUJ: error recovery", () => {
  for (const { field, name, route, title, value } of [
    {
      field: (page: Page) => llmForm(page).address,
      name: "AI service",
      route: "/settings/api",
      title: "AI 服务设置",
      value: "https://api.deepseek.com/v1",
    },
    {
      field: (page: Page) => page.locator("#base_font_size_px"),
      name: "app",
      route: "/settings/system",
      title: "程序设置",
      value: /^\d+$/,
    },
  ]) {
    test(`the ${name} settings say why they cannot load and come up on a retry`, async ({ page }) => {
      await breakFromStart(page, "config.get", "配置文件暂时读不出来");
      await openControlledApp(page, route);

      const retry = page.getByRole("button", { exact: true, name: "重试" });
      await expect(retry).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText("操作失败")).toBeVisible();
      await expect(page.getByText("配置文件暂时读不出来")).toBeVisible();
      await expect(saveButton(page)).toHaveCount(0);

      // One press asks twice before it gives up.
      const asked = await callCount(page, "config.get");
      await retry.click();
      await expect.poll(() => callCount(page, "config.get")).toBeGreaterThanOrEqual(asked + 2);
      await expect(retry).toBeVisible();
      await expect(field(page)).toHaveCount(0);

      await repair(page, "config.get");
      await retry.click();
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(field(page)).toHaveValue(value);
      await expect(page.getByText("配置文件暂时读不出来")).toHaveCount(0);
    });
  }

  // These settings are stored in two halves, one after the other.
  for (const [half, call] of [
    ["first", "config.saveApi"],
    ["second", "config.saveSystem"],
  ]) {
    test(`a save that fails in its ${half} half keeps what was typed, and saving again stores it`, async ({ page }) => {
      await openControlledApp(page, "/settings/api");
      const { address, key, model } = llmForm(page);
      await expect(address).toHaveValue("https://api.deepseek.com/v1", { timeout: 45_000 });
      await page.getByRole("radio", { name: /^关闭语音/ }).check();
      await address.fill("https://llm.example.com/v1");
      await key.fill("made-up-key");
      await model.fill("made-up-model");

      await failNextCall(page, call, "磁盘已满");
      await saveButton(page).click();
      await expect(toast(page, "保存失败")).toContainText("磁盘已满");
      await expect(address).toHaveValue("https://llm.example.com/v1");
      await expect(key).toHaveValue("made-up-key");
      await expect(model).toHaveValue("made-up-model");
      await expect(toast(page, "API 设定已保存")).toHaveCount(0);
      if (half === "first") {
        expect((await storedConfig(page)).api.llm_base_url).toBe("https://api.deepseek.com/v1");
      }

      await expect(saveButton(page)).toBeEnabled();
      await saveButton(page).click();
      await expect(toast(page, "API 设定已保存")).toBeVisible();
      const { api } = await storedConfig(page);
      expect(api).toMatchObject({
        llm_api_key: { [String(api.llm_provider)]: "made-up-key" },
        llm_base_url: "https://llm.example.com/v1",
        llm_model: { [String(api.llm_provider)]: "made-up-model" },
      });
      await goToRoute(page, "/settings/system");
      await expect(page.locator(".system-page")).toBeVisible();
      await goToRoute(page, "/settings/api");
      await expect(address).toHaveValue("https://llm.example.com/v1");
      await expect(key).toHaveValue("made-up-key");
      await expect(model).toHaveValue("made-up-model");
    });
  }

  test("app settings that could not be saved stay in the form and are not stored", async ({ page }) => {
    await openControlledApp(page, "/settings/system");
    const room = page.locator("#live_room_id");
    await expect(room).toBeVisible({ timeout: 45_000 });
    await room.fill("made-up-room");
    await failNextCall(page, "config.saveSystem", "磁盘已满");
    await saveButton(page).click();
    await expect(toast(page, "保存失败")).toContainText("磁盘已满");
    await expect(room).toHaveValue("made-up-room");
    expect((await storedConfig(page)).system.live_room_id).not.toBe("made-up-room");

    await saveButton(page).click();
    await expect(toast(page, "系统设置已保存")).toBeVisible();
    await goToRoute(page, "/settings/api");
    await expect(page.locator(".api-page")).toBeVisible();
    await goToRoute(page, "/settings/system");
    await expect(room).toHaveValue("made-up-room");
  });

  test("a plugin whose install breaks off is listed nowhere as installed, and can be installed again", async ({
    page,
  }) => {
    await openControlledApp(page, "/settings/plugins");
    const installed = page.locator(".plugin-card");
    await expect(installed).toHaveCount(1, { timeout: 45_000 });
    await page.getByRole("tab", { name: "发现" }).click();
    const offer = page.locator(".plugin-market-card").filter({ hasText: "Vision Demo" });
    await offer.getByRole("button", { name: "安装" }).click();

    // Halfway through, once.
    await page.evaluate(() => {
      const { plugins } = (window as unknown as { __SHINSEKAI_IPC__: CujPlatform }).__SHINSEKAI_IPC__;
      const install = plugins.install;
      plugins.install = (_input, options) => {
        plugins.install = install;
        const task = { id: "made-up", message: "正在安装依赖", phase: "pip", progress: 0.6, status: "running" };
        options?.onTaskUpdate?.(task);
        return new Promise((_resolve, reject) => {
          window.CUJ_GIVE_UP = () => {
            options?.onTaskUpdate?.({ ...task, message: "依赖装不上", phase: "failed", status: "failed" });
            reject(new Error("依赖装不上"));
          };
        });
      };
    });
    const dialog = page.getByRole("dialog", { name: "选择插件版本" });
    await dialog.getByRole("button", { exact: true, name: "安装" }).click();
    await expect(dialog.locator(".task-progress")).toContainText("正在安装依赖");
    await dialog.getByRole("button", { exact: true, name: "取消" }).click();
    await expect(dialog).toBeVisible();

    await page.evaluate(() => window.CUJ_GIVE_UP());
    await expect(toast(page, "安装失败")).toContainText("依赖装不上");
    await expect(dialog.locator(".task-progress")).toContainText("依赖装不上");
    await dialog.getByRole("button", { exact: true, name: "取消" }).click();
    await expect(dialog).toBeHidden();
    await expect(offer.getByText("已安装")).toHaveCount(0);
    await page.getByRole("tab", { name: "已安装" }).click();
    await expect(installed).toHaveCount(1);
    await expect(installed).toContainText("内置工具");

    await page.getByRole("tab", { name: "发现" }).click();
    await offer.getByRole("button", { name: "安装" }).click();
    await expect(dialog.locator(".task-progress")).toHaveCount(0);
    await dialog.getByRole("button", { exact: true, name: "安装" }).click();
    await expect(toast(page, "插件已安装")).toBeVisible();
    await dialog.getByRole("button", { exact: true, name: "确定" }).click();
    await expect(offer.getByRole("button", { name: "已安装" })).toBeDisabled();
    await page.getByRole("tab", { name: "已安装" }).click();
    await expect(installed).toHaveCount(2);
    await expect(installed.filter({ hasText: "视觉理解示例" })).toHaveCount(1);
  });

  test("a line that did not get through is back in the field, and the chat goes on", async ({ page }) => {
    await openControlledApp(page, "/chat");
    const input = page.getByRole("textbox", { name: "输入对白" });
    const words = page.locator(".dialog-layer__text");
    const options = page.getByRole("list", { name: "对话选项" }).getByRole("button");
    await expect(options).toHaveText(["继续", "查看历史", "切换角色"], { timeout: 45_000 });

    await breakNextCommand(page, "send-message");
    await input.fill("今天过得怎么样");
    await page.getByRole("button", { exact: true, name: "发送" }).click();
    await expect(words).toContainText("今天过得怎么样");
    await expect(options).toHaveCount(0);

    await page.evaluate(() => window.CUJ_GIVE_UP());
    await expect(toast(page, "操作失败")).toContainText("聊天服务没有回应");
    await expect(input).toHaveValue("今天过得怎么样");
    await expect(words).toHaveCount(0);
    await expect(options).toHaveText(["继续", "查看历史", "切换角色"]);

    await page.getByRole("button", { exact: true, name: "发送" }).click();
    await expect(words).toContainText("收到：今天过得怎么样");
    await expect(input).toHaveValue("");
    await expect(input).toBeEnabled();
  });

  test("an option that did not get through can be picked again", async ({ page }) => {
    await openControlledApp(page, "/chat");
    const words = page.locator(".dialog-layer__text");
    const options = page.getByRole("list", { name: "对话选项" }).getByRole("button");
    await expect(options).toHaveText(["继续", "查看历史", "切换角色"], { timeout: 45_000 });

    await breakNextCommand(page, "submit-option");
    await options.filter({ hasText: "切换角色" }).click();
    await expect(options).toHaveCount(0);
    await page.evaluate(() => window.CUJ_GIVE_UP());
    await expect(toast(page, "操作失败")).toContainText("聊天服务没有回应");
    await expect(options).toHaveText(["继续", "查看历史", "切换角色"]);

    await options.filter({ hasText: "继续" }).click();
    await expect(words).toContainText("继续");
    await expect(options).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "输入对白" })).toBeEnabled();
  });

  test("after a save that got only halfway the form shows what is really stored", async ({ page }) => {
    await openControlledApp(page, "/settings/api");
    const { address, key, model } = llmForm(page);
    await expect(address).toHaveValue("https://api.deepseek.com/v1", { timeout: 45_000 });
    await page.getByRole("radio", { name: /^关闭语音/ }).check();
    await address.fill("https://llm.example.com/v1");
    await key.fill("made-up-key");
    await model.fill("made-up-model");
    await failNextCall(page, "config.saveSystem", "磁盘已满");
    await saveButton(page).click();
    await expect(toast(page, "保存失败")).toBeVisible();

    await goToRoute(page, "/settings/system");
    await expect(page.locator(".system-page")).toBeVisible();
    await goToRoute(page, "/settings/api");
    await expect(address).toBeVisible();
    expect((await storedConfig(page)).api.llm_base_url).toBe("https://llm.example.com/v1");
    await expect(address).toHaveValue("https://llm.example.com/v1");
    await expect(key).toHaveValue("made-up-key");
    await expect(model).toHaveValue("made-up-model");

    // Old values in the form would be written back by the next save.
    await saveButton(page).click();
    await expect(toast(page, "API 设定已保存")).toBeVisible();
    expect((await storedConfig(page)).api.llm_base_url).toBe("https://llm.example.com/v1");
  });
});
