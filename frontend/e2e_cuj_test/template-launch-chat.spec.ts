import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { expectHeldCalls, goToRoute, holdCalls, openControlledApp, releaseCalls } from "./controlledApp";

declare global {
  interface Window {
    /** The system prompts written so far, first to last. */
    CUJ_PROMPTS: string[];
  }
}

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);

const button = (scope: Page | ReturnType<Page["locator"]>, name: string) =>
  scope.getByRole("button", { exact: true, name });

const toast = (page: Page, title: string) =>
  page.locator(".toast").filter({ has: page.getByText(title, { exact: true }) });

const running = (page: Page, title: string) =>
  page.getByRole("heading", { exact: true, name: `当前正在聊天：${title}` });

async function openChats(page: Page) {
  await openControlledApp(page, "/settings/templates");
  await expect(page.getByRole("heading", { exact: true, level: 1, name: "聊天" })).toBeVisible({ timeout: 60_000 });
}

/** The way in on a wide screen: a dialog for the name and the kind, then the page with everything else. */
async function setUpChat(page: Page, title: string) {
  await button(page, "新建聊天").click();
  const create = page.getByRole("dialog", { name: "新建聊天" });
  await create.getByRole("textbox", { name: "聊天名称（可选）" }).fill(title);
  await expect(create.getByRole("radio", { name: "普通聊天" })).toBeChecked();
  await button(create, "下一步").click();
  await expect(page.getByRole("textbox", { name: "聊天名称（可选）" })).toHaveValue(title);

  await button(page, "编辑角色").click();
  const cast = page.getByRole("dialog", { name: "选择与配置角色" });
  await button(cast, "Nanami").click();
  await button(cast, "确定").click();
  await expect(cast).toBeHidden();
}

/** The chat is on the stage, and its character answers. */
async function expectAnswer(page: Page, line: string) {
  await expect(page).toHaveURL(/#\/chat$/);
  await page.getByRole("textbox", { name: "输入对白" }).fill(line);
  await button(page, "发送").click();
  await expect(page.locator(".dialog-layer__text")).toContainText(`收到：${line}`);
  await expect(page.locator(".dialog-layer__name")).toContainText("Nanami");
}

async function startChat(page: Page, title: string) {
  await setUpChat(page, title);
  await button(page, "创建并开始").click();
  await expectAnswer(page, `你好，${title}`);
}

async function endChat(page: Page) {
  await goToRoute(page, "/settings/templates");
  await button(page, "结束对话").click();
  await button(page.getByRole("dialog", { name: "结束对话" }), "结束对话").click();
  await expect(button(page, "新建聊天")).toBeEnabled();
}

test.describe("CUJ: template generation and chat launch", () => {
  test("generates a template from selected characters and background", async ({ page }) => {
    await openChats(page);
    // The preview writes no system prompt. This one names what it was asked for.
    await page.evaluate(() => {
      const { templates } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const generate = templates.generate;
      window.CUJ_PROMPTS = [];
      templates.generate = async (input) => {
        const template = await generate(input);
        const system = `${input.characters.join()} @ ${input.backgroundName}: ${input.scenario}`;
        window.CUJ_PROMPTS.push(system);
        return { ...template, system };
      };
    });
    await setUpChat(page, "窗边的晚上");
    await page
      .locator(".template-side-field")
      .filter({ has: page.getByText("背景", { exact: true }) })
      .getByRole("combobox")
      .click();
    await page.getByRole("option", { name: "默认房间" }).click();
    // The prompt follows the cast and the background by itself; a new scenario waits for the button.
    await expect.poll(() => page.evaluate(() => window.CUJ_PROMPTS.at(-1))).toMatch(/^Nanami @ 默认房间: /);
    await page.getByRole("textbox", { name: "用户提示词" }).fill("A quiet evening conversation near the window.");

    await button(page, "编辑系统提示词").click();
    const dialog = page.getByRole("dialog", { name: "编辑系统提示词与生成规则" });
    const system = dialog.getByRole("textbox", { name: "系统模板" });
    await expect(system).toHaveValue(/^Nanami @ 默认房间: /);
    await expect(system).not.toHaveValue(/A quiet evening/);
    await button(dialog, "重新生成").click();
    await expect(system).toHaveValue("Nanami @ 默认房间: A quiet evening conversation near the window.");
    await button(dialog, "确定").click();
    await expect(dialog).toBeHidden();

    await page.getByRole("textbox", { name: /^模板名/ }).fill("cuj-template");
    await button(page, "保存").click();
    await expect(toast(page, "模板已保存")).toBeVisible();
    const saved = await page.evaluate(async () => {
      const list = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.templates.list();
      return list.find((template) => template.name === "cuj-template");
    });
    expect(saved).toMatchObject({
      scenario: "A quiet evening conversation near the window.",
      system: "Nanami @ 默认房间: A quiet evening conversation near the window.",
    });
  });

  test("a template that is chosen while a system prompt is being written keeps its own", async ({ page }) => {
    await openChats(page);
    // Two templates to choose from, and prompts that name what they were asked for.
    await page.evaluate(async () => {
      const { templates } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const { generate } = templates;
      window.CUJ_PROMPTS = [];
      templates.generate = async (input) => {
        const template = await generate(input);
        window.CUJ_PROMPTS.push(input.characters.join());
        return { ...template, system: `rules for ${input.characters.join()}` };
      };
      const [first] = await templates.list();
      for (const name of ["cuj-harbour", "cuj-night-train"]) {
        const scenario = `${name} scene`;
        await templates.save({ ...first, baseScenario: scenario, id: "", name, scenario, system: `${name} rules` });
      }
    });
    await holdCalls(page, "templates.generate");
    await setUpChat(page, "窗边的晚上");
    await expectHeldCalls(page, "templates.generate");
    const choice = page.locator(".template-topbar-field--select").getByRole("combobox");
    await choice.click();
    await page.getByRole("option", { name: "cuj-night-train" }).click();
    await expect(page.getByRole("textbox", { name: "用户提示词" })).toHaveValue("cuj-night-train scene");

    await releaseCalls(page, "templates.generate");
    await expect.poll(() => page.evaluate(() => window.CUJ_PROMPTS)).toEqual(["Nanami"]);
    await button(page, "编辑系统提示词").click();
    const dialog = page.getByRole("dialog", { name: "编辑系统提示词与生成规则" });
    await expect(dialog.getByRole("textbox", { name: "系统模板" })).toHaveValue("cuj-night-train rules");
    await button(dialog, "取消").click();
    await expect(choice).toContainText("cuj-night-train");
    await button(page, "保存").click();
    await expect(toast(page, "模板已保存")).toBeVisible();
    const saved = await page.evaluate(async () => {
      const list = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.templates.list();
      return list.find((template) => template.name === "cuj-night-train");
    });
    expect(saved).toMatchObject({ scenario: "cuj-night-train scene", system: "cuj-night-train rules" });
  });

  test("a chat set up on a wide screen starts, and the list leads back to it", async ({ page }) => {
    await openChats(page);
    await startChat(page, "窗边的晚上");
    await goToRoute(page, "/settings/templates");
    await expect(running(page, "窗边的晚上")).toBeVisible();
    await expect(page.locator(".conversation-card")).toHaveCount(1);
    await expect(page.locator(".conversation-card")).toContainText("Nanami");
    await expect(button(page, "新建聊天")).toBeDisabled();

    await button(page, "打开聊天").click();
    await expectAnswer(page, "我回来了");
  });

  test("the AI services page starts the last chat again", async ({ page }) => {
    await openChats(page);
    await startChat(page, "窗边的晚上");
    await endChat(page);
    await startChat(page, "清晨的咖啡");
    await endChat(page);
    await goToRoute(page, "/settings/api");
    await button(page, "加载上次聊天并启动").click();

    await expectAnswer(page, "我又来了");
    await goToRoute(page, "/settings/templates");
    await expect(running(page, "清晨的咖啡")).toBeVisible();
    await expect(page.locator(".conversation-card")).toHaveCount(2);
  });
});
