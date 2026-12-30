import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { openControlledApp } from "./controlledApp";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

/** The fields that settings pages are built from. */
test.setTimeout(90_000);

test("the list of models closes when the focus moves outside", async ({ page }) => {
  await openControlledApp(page, "/settings/api");
  const section = page.locator("#api-llm");
  const model = section.getByRole("combobox", { name: /^模型 ID/ });
  const openList = section.getByRole("button", { exact: true, name: "模型 ID" });
  await expect(model).toBeVisible({ timeout: 60_000 });
  await model.fill("deepseek-chat");

  const list = page.getByRole("listbox");
  await openList.click();
  await expect(list.getByRole("option", { name: "deepseek-chat" })).toBeVisible();
  await page.getByRole("heading", { level: 1, name: "AI 服务设置" }).click();
  await expect(list).toHaveCount(0);

  await openList.click();
  await expect(list).toBeVisible();
  await section.getByRole("textbox", { name: "LLM API Key" }).focus();
  await expect(list).toHaveCount(0);
  await expect(model).toHaveValue("deepseek-chat");
});

/** Gives the preview's plugin a settings page with words of its own in the language of the app. */
async function givePluginSettings(page: Page) {
  await page.evaluate(() => {
    const { plugins } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    const settings = {
      description: "Default description",
      i18n: {
        zh_CN: {
          description: "这一页的说明",
          groups: {
            main: {
              fields: {
                displayName: { label: "显示名称", placeholder: "名称" },
                extra: { label: "附加数据" },
                mode: { label: "工作方式", options: { auto: "自动", manual: "手动" } },
              },
              title: "基本设置",
            },
          },
          restartHint: "重启后生效",
          title: "插件自己的标题",
        },
      },
      id: "settings",
      kind: "settings" as const,
      order: 0,
      pluginId: "core-tools",
      pluginVersion: "built-in",
      restartHint: "Restart required",
      schema: [
        {
          fields: [
            { defaultValue: "", key: "displayName", label: "Name", placeholder: "Name", type: "text" as const },
            {
              defaultValue: "auto",
              key: "mode",
              label: "Mode",
              options: [
                { label: "Auto", value: "auto" },
                { label: "Manual", value: "manual" },
              ],
              type: "select" as const,
            },
            { defaultValue: {}, key: "extra", label: "Extra", span: "full" as const, type: "json" as const },
          ],
          id: "main",
          title: "Main",
        },
      ],
      title: "Settings",
      values: { displayName: "Miku", extra: { rate: 1 }, mode: "auto" } as Record<string, unknown>,
    };
    const detail = async (id: string) => {
      const plugin = (await plugins.list()).find((item) => item.entry === id)!;
      return { page: structuredClone(settings), pages: [structuredClone(settings)], plugin };
    };
    plugins.getUi = detail;
    plugins.saveUiConfig = async (id, pageId, values) => {
      document.documentElement.dataset.cujSaved = JSON.stringify({ id, pageId, values });
      settings.values = { ...values };
      return { ...(await detail(id)), message: "Saved" };
    };
  });
}

test("a plugin's settings page speaks the language of the app, and saving hands over every value", async ({ page }) => {
  await openControlledApp(page, "/settings/plugins");
  await expect(page.getByRole("heading", { level: 1, name: "插件管理" })).toBeVisible({ timeout: 60_000 });
  await givePluginSettings(page);
  await page.getByRole("button", { exact: true, name: "插件设置" }).click();

  await expect(page.getByText("这一页的说明")).toBeVisible();
  await expect(page.getByRole("heading", { name: "基本设置" })).toBeVisible();
  const name = page.getByRole("textbox", { name: "显示名称" });
  const mode = page
    .locator(".field-row")
    .filter({ has: page.getByText("工作方式", { exact: true }) })
    .getByRole("combobox");
  const extra = page.getByRole("textbox", { name: "附加数据" });
  await expect(name).toHaveValue("Miku");
  await expect(mode).toHaveText("自动");

  await name.fill("Rin");
  await mode.click();
  await page.getByRole("option", { exact: true, name: "手动" }).click();
  await extra.fill('{"rate":2}');
  await extra.blur();
  await page.getByRole("button", { exact: true, name: "保存设置" }).click();

  await expect(page.locator(".toast").filter({ hasText: "重启后生效" })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(document.documentElement.dataset.cujSaved ?? "null"));
  expect(saved).toEqual({
    // A plugin is looked up by its entry.
    id: "plugins.core_tools.plugin:CoreToolsPlugin",
    pageId: "settings",
    values: { displayName: "Rin", extra: { rate: 2 }, mode: "manual" },
  });
});
