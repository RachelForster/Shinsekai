import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { callCount, openControlledApp } from "./controlledApp";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);

async function openPlugins(page: Page, tab?: "MCP" | "发现") {
  await openControlledApp(page, "/settings/plugins");
  await expect(page.getByRole("heading", { level: 1, name: "插件管理" })).toBeVisible({ timeout: 60_000 });
  if (tab) await openTab(page, tab);
}

async function openTab(page: Page, name: "MCP" | "发现" | "已安装") {
  await page.getByRole("tab", { exact: true, name }).click();
  await expect(page.getByRole("heading", { exact: true, level: 2, name })).toBeVisible();
}

const button = (scope: Page | ReturnType<Page["locator"]>, name: string) =>
  scope.getByRole("button", { exact: true, name });

const toast = (page: Page, title: string) =>
  page.locator(".toast").filter({ has: page.getByText(title, { exact: true }) });

test.describe("CUJ: plugin management", () => {
  test("installs a plugin from the discovery catalog", async ({ page }) => {
    await openPlugins(page, "发现");
    const offer = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Vision Demo" }) });
    await button(offer, "安装").click();
    const dialog = page.getByRole("dialog", { name: "选择插件版本" });
    await button(dialog, "安装").click();

    await expect(toast(page, "插件已安装")).toContainText("Vision Demo");
    await expect(dialog.locator(".task-progress")).toContainText("100%");
    await button(dialog, "确定").click();
    await expect(dialog).toBeHidden();
    await expect(button(offer, "已安装")).toBeDisabled();

    await openTab(page, "已安装");
    const card = page.getByRole("article").filter({ hasText: "插件 ID: vision-demo" });
    await expect(card).toContainText("已启用");
    await expect(card).toContainText("1.2.0");
  });

  test("opens plugin configuration, edits fields, and saves", async ({ page }) => {
    await openPlugins(page);
    // The sample plugin has no settings of its own; these are stored the way a real plugin's are.
    await page.evaluate(() => {
      const { plugins } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const field = (key: string, label: string) => ({ key, label });
      const settings = {
        id: "reader",
        kind: "settings" as const,
        order: 0,
        pluginId: "core-tools",
        pluginVersion: "built-in",
        schema: [
          {
            fields: [
              { ...field("folder", "文件夹"), type: "text" as const },
              { ...field("limit", "最多几份"), max: 9, min: 1, type: "integer" as const },
              { ...field("watch", "自动读取"), type: "boolean" as const },
            ],
            id: "files",
            title: "读取文件",
          },
        ],
        title: "文件工具",
        values: { folder: "notes", limit: 3, watch: false } as Record<string, unknown>,
      };
      const detail = async (id: string) => {
        const plugin = (await plugins.list()).find((item) => item.id === id)!;
        return { page: structuredClone(settings), pages: [structuredClone(settings)], plugin };
      };
      plugins.getUi = async (id) => detail(id);
      plugins.saveUiConfig = async (id, pageId, values) => {
        if (pageId !== settings.id) throw new Error(`No such page: ${pageId}`);
        settings.values = { ...values };
        return { ...(await detail(id)), message: "重启后生效" };
      };
    });
    await button(page, "插件设置").click();
    await expect(page.getByRole("heading", { level: 1, name: /内置工具/ })).toBeVisible();
    const folder = page.getByRole("textbox", { name: "文件夹" });
    const limit = page.getByRole("spinbutton", { name: "最多几份" });
    const watch = page.getByRole("checkbox", { name: "自动读取" });
    await expect(folder).toHaveValue("notes");
    await expect(limit).toHaveValue("3");
    await expect(watch).not.toBeChecked();

    await folder.fill("letters");
    await limit.fill("7");
    await page.getByText("自动读取", { exact: true }).click();
    await expect(watch).toBeChecked();
    await button(page, "保存设置").click();
    await expect(toast(page, "插件设置已保存")).toContainText("重启后生效");

    await button(page, "返回插件列表").click();
    await expect(page.getByRole("heading", { level: 1, name: "插件管理" })).toBeVisible();
    await button(page, "插件设置").click();
    await expect(folder).toHaveValue("letters");
    await expect(limit).toHaveValue("7");
    await expect(watch).toBeChecked();
  });

  test("disables, enables, and uninstalls a plugin", async ({ page }) => {
    await openPlugins(page);
    const card = page.getByRole("article").filter({ hasText: "插件 ID: core-tools" });
    await expect(card).toContainText("已启用");
    await button(card, "停用").click();
    await expect(toast(page, "插件已停用")).toBeVisible();
    await expect(card).toContainText("已停用");
    await button(card, "启用").click();
    await expect(toast(page, "插件已启用")).toBeVisible();
    await expect(card).toContainText("已启用");

    await button(card, "卸载").click();
    const question = page.getByRole("dialog", { name: "卸载插件" });
    await expect(question).toContainText("内置工具");
    await button(question, "取消").click();
    await expect(question).toBeHidden();
    await expect(card).toBeVisible();
    expect(await callCount(page, "plugins.uninstall")).toBe(0);
    await button(card, "卸载").click();
    await button(question, "卸载").click();
    await expect(toast(page, "插件已卸载")).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByText("0 个插件")).toBeVisible();
  });

  test("edits MCP config, previews tools, and applies changes", async ({ page }) => {
    await openPlugins(page, "MCP");
    const timeout = page.getByRole("spinbutton", { name: "默认调用超时" });
    await expect(timeout).toHaveValue("300");
    await timeout.fill("123");

    await expect(page.getByText("未获取到工具。")).toBeVisible();
    await button(page, "刷新工具列表").click();
    await expect(toast(page, "MCP 工具列表已刷新")).toBeVisible();
    await expect(page.getByRole("row", { name: /demo_search/ })).toBeVisible();

    await button(page, "保存并应用").click();
    await expect(toast(page, "MCP 配置已保存")).toBeVisible();
    const stored = await page.evaluate(() => (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.mcp.getConfig());
    expect(stored.default_call_timeout).toBe(123);
    await openTab(page, "已安装");
    await openTab(page, "MCP");
    await expect(timeout).toHaveValue("123");
  });

  test("runs app self-update flow and shows task progress", async ({ page }) => {
    await openPlugins(page, "发现");
    await button(page, "更新主程序").click();
    const dialog = page.getByRole("dialog", { name: "更新主程序" });
    await expect(dialog).toContainText("RachelForster/Shinsekai");
    await button(dialog, "更新").click();

    await expect(toast(page, "主程序已更新")).toContainText("已模拟更新到");
    await expect(page.locator(".task-progress").last()).toContainText("100%");
  });
});
