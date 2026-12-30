import { expect, test, type Page } from "@playwright/test";

import { goToRoute, openControlledApp } from "./controlledApp";
import { collectPageErrors, expectNoPageErrors } from "./helpers";

test.setTimeout(90_000);

const button = (page: Page, name: string) => page.getByRole("button", { exact: true, name });
const options = (page: Page) => page.getByRole("list", { name: "对话选项" });
const line = (page: Page) => page.locator(".dialog-layer__text");
const status = (page: Page, text: string) =>
  page.getByRole("toolbar", { name: "聊天工具" }).getByText(text, { exact: true });

async function openStage(page: Page) {
  await openControlledApp(page, "/chat");
  await expect(options(page)).toBeVisible({ timeout: 60_000 });
}

/** Stops the clock, so a state that lasts half a second is seen on a slow computer too. */
async function openStageWithStoppedClock(page: Page) {
  await page.clock.install();
  await openStage(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
}

/** With a line on the stage the toolbar over the input shows its buttons while the pointer is on the line. */
async function useToolbar(page: Page, name: string) {
  await page.locator(".dialog-layer").hover();
  await button(page, name).click();
}

async function pickFirstOption(page: Page) {
  await options(page).getByRole("button", { name: "继续" }).click();
  await expect(line(page)).toHaveText("已选择「继续」");
}

test.describe("CUJ: chat stage", () => {
  test("submits an option and observes stage state changes", async ({ page }) => {
    const pageErrors = collectPageErrors(page);
    await openStageWithStoppedClock(page);
    await expect(status(page, "空闲")).toBeVisible();
    await expect(status(page, "快照模式")).toBeVisible();

    await options(page).getByRole("button", { name: "继续" }).click();
    await page.clock.runFor(500);
    await expect(status(page, "生成中")).toBeVisible();
    await expect(line(page)).toHaveText("选择：继续");
    await expect(options(page)).toHaveCount(0);

    await page.clock.runFor(2000);
    await expect(status(page, "空闲")).toBeVisible();
    await expect(line(page)).toHaveText("已选择「继续」");
    await expectNoPageErrors(pageErrors);
  });

  test("sends typed dialogue, and a click on the reply ends its speech", async ({ page }) => {
    await openStageWithStoppedClock(page);
    const input = page.getByRole("textbox", { name: "输入对白" });
    const speaker = page.locator(".dialog-layer__name");
    await expect(button(page, "发送")).toBeDisabled();
    await input.fill("一起去看日出吧");
    await button(page, "发送").click();
    await expect(input).toHaveValue("");
    await expect(options(page)).toHaveCount(0);
    await expect(speaker).toHaveText("你");
    await expect(line(page)).toHaveText("一起去看日出吧");
    await expect(status(page, "生成中")).toBeVisible();

    // The preview speaks its reply from 0.7 s to 1.4 s after sending, so by itself it would still go on.
    await page.clock.runFor(800);
    await expect(speaker).toHaveText("Nanami");
    await expect(line(page)).toHaveText("收到：一起去看日出吧");
    await expect(status(page, "朗读中")).toBeVisible();
    await line(page).click();
    await page.clock.runFor(200);
    await expect(status(page, "空闲")).toBeVisible();
  });

  test("opens the history, and clears it only after asking", async ({ page }) => {
    await openStage(page);
    await pickFirstOption(page);
    await page.getByRole("textbox", { name: "输入对白" }).fill("你好，Nanami");
    await button(page, "发送").click();
    await expect(line(page)).toHaveText("收到：你好，Nanami");
    await useToolbar(page, "打开历史");
    const history = page.getByRole("dialog", { name: "对话历史记录" });
    for (const said of ["已选择「继续」", "你好，Nanami", "收到：你好，Nanami"]) {
      await expect(history.getByText(said, { exact: true })).toBeVisible();
    }

    await history.getByRole("button", { exact: true, name: "清空历史" }).click();
    const question = page.getByRole("dialog", { name: "清空历史" });
    await question.getByRole("button", { exact: true, name: "取消" }).click();
    await expect(question).toHaveCount(0);
    await expect(history).toContainText("已选择「继续」");

    await history.getByRole("button", { exact: true, name: "清空历史" }).click();
    await question.getByRole("button", { exact: true, name: "清空" }).click();
    await expect(question).toHaveCount(0);
    await expect(page.locator(".toast").filter({ hasText: "历史已清空" })).toBeVisible();
    await expect(history).toContainText("当前还没有历史记录。");
    await expect(line(page)).toHaveText("浏览器预览历史已清空。");
    await expect(options(page)).toHaveCount(0);
  });

  test("switches voice input on and off, and the language of the voice", async ({ page }) => {
    await openStage(page);
    await button(page, "恢复识别").click();
    await expect(status(page, "聆听中")).toBeVisible();
    await button(page, "暂停识别").click();
    await expect(status(page, "已暂停")).toBeVisible();
    await expect(button(page, "恢复识别")).toBeVisible();

    await pickFirstOption(page);
    await useToolbar(page, "聊天界面设置");
    const settings = page.getByRole("dialog", { name: "聊天界面设置" });
    const language = settings.getByRole("combobox", { name: "语音目标语言" });
    await expect(language).toHaveText("日本語");
    await language.click();
    await page.getByRole("option", { name: "English" }).click();
    await expect(language).toHaveText("English");
    await settings.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(settings).toHaveCount(0);
    await useToolbar(page, "聊天界面设置");
    await expect(language).toHaveText("English");
  });

  test("applies a theme to the stage and keeps it", async ({ page }) => {
    await openStage(page);
    await pickFirstOption(page);
    await expect(line(page)).toHaveCSS("color", "rgb(255, 255, 255)");

    await page.getByRole("toolbar", { name: "聊天工具" }).hover();
    await button(page, "主题管理").click();
    const themes = page.getByRole("dialog", { name: "聊天主题" });
    const neon = themes.getByRole("article").filter({ hasText: "霓虹夜城" });
    await neon.getByRole("button", { exact: true, name: "应用" }).click();
    await expect(neon.getByRole("button", { exact: true, name: "当前使用" })).toBeDisabled();
    await themes.getByRole("button", { exact: true, name: "关闭" }).click();
    await expect(line(page)).toHaveCSS("color", "rgb(233, 251, 255)");

    await goToRoute(page, "/settings/templates");
    await expect(page.getByRole("heading", { exact: true, level: 1, name: "聊天" })).toBeVisible();
    await goToRoute(page, "/chat");
    await expect(line(page)).toHaveCSS("color", "rgb(233, 251, 255)");
  });
});
