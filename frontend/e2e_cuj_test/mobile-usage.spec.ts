import { expect, test } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { openControlledApp } from "./controlledApp";
import { button, chooseFromMore, openStage, usagePage } from "./phoneStage";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);
test.use({ hasTouch: true, viewport: { height: 844, width: 390 } });

test.describe("CUJ: usage and cost on the phone", () => {
  test("the stage shows what the chat cost, keeps an own price, and goes back", async ({ page }) => {
    await openStage(page);
    await chooseFromMore(page, "用量");
    const usage = usagePage(page);
    const total = usage.locator(".usage-phone__sum dd");
    await expect(usage.getByRole("tab", { name: "全部" })).toHaveAttribute("aria-selected", "true");
    await expect(total).toHaveText("¥1.04");
    await usage.getByRole("combobox", { name: "显示货币" }).selectOption("USD");
    await expect(total).toHaveText("$0.16");

    const picture = usage.getByRole("button", { name: /^Qwen\/Qwen-Image/ });
    await expect(picture).toContainText("未定价");
    await picture.click();
    await usage.getByLabel("每张图").fill("0.2");
    await button(usage, "保存").click();
    await expect(usage.getByLabel("每张图")).toHaveCount(0);

    await button(usage, "返回").click();
    await expect(usage).toHaveCount(0);

    await chooseFromMore(page, "用量");
    await expect(total).toHaveText("$0.16");
    await picture.click();
    await expect(usage.getByLabel("每张图")).toHaveValue("0.2");
  });

  test("a chat that used nothing says so, and figures that failed to load come back alone", async ({ page }) => {
    await openStage(page);
    await page.evaluate(() => {
      const { usage } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const summary = usage.summary;
      usage.summary = async (options) => {
        const state = document.documentElement.dataset.cujUsage;
        if (state === "unreachable") throw new Error("offline");
        const full = await summary(options);
        return state === "full" ? full : { ...full, features: [], requests: 0, rows: [], totals: [] };
      };
    });
    await chooseFromMore(page, "用量");
    const usage = usagePage(page);
    const total = usage.locator(".usage-phone__sum dd");
    await expect(usage.getByRole("status")).toHaveText("还没有用量记录。发一条消息后这里会出现明细。");
    await expect(total).toHaveText("¥0.00");
    await expect(usage.getByRole("heading", { name: "接口明细" })).toHaveCount(0);
    await button(usage, "返回").click();
    await expect(usage).toHaveCount(0);

    await page.evaluate(() => (document.documentElement.dataset.cujUsage = "unreachable"));
    await chooseFromMore(page, "用量");
    await expect(usage.getByRole("status")).toHaveText("用量更新失败，稍后会自动重试。");
    await expect(total).toHaveText("—");
    await page.evaluate(() => (document.documentElement.dataset.cujUsage = "full"));
    await expect(total).toHaveText("¥1.04", { timeout: 15_000 });
    await expect(usage.getByRole("status")).toHaveCount(0);
  });

  test("the settings show the balances, and one that is typed in stays until it is removed", async ({ page }) => {
    await openControlledApp(page, "/settings/more");
    const open = button(page, "用量");
    await open.click({ timeout: 60_000 });
    const usage = usagePage(page);
    const provider = (name: string) => usage.locator(".usage-phone__provider").filter({ hasText: name });
    await expect(provider("Deepseek")).toContainText("剩余 ¥18.40");

    const gemini = provider("Gemini");
    await button(gemini, "手填余额").click();
    await expect(button(gemini, "保存")).toBeDisabled();
    await gemini.getByLabel("金额").fill("25");
    await button(gemini, "保存").click();
    await expect(gemini).toContainText("预估剩余¥25.00");

    await button(usage, "关闭").click();
    await expect(usage).toHaveCount(0);
    await open.click();
    await expect(gemini).toContainText("预估剩余¥25.00");
    await button(gemini, "移除手填余额").click();
    await expect(gemini).not.toContainText("预估剩余");
    await expect(button(gemini, "手填余额")).toBeVisible();
  });
});
