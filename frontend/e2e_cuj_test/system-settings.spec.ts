import { expect, test } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { goToRoute, openControlledApp } from "./controlledApp";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);

test.describe("CUJ: system settings", () => {
  test("shows a new theme colour at once, and keeps it with the other settings once saved", async ({ page }) => {
    await openControlledApp(page, "/settings/system");
    const root = page.locator("html");
    const colour = page.getByLabel("主题色", { exact: true });
    const fontSize = page.getByRole("spinbutton", { name: "基础字号" });
    const room = page.getByRole("textbox", { name: "直播间 ID" });
    const stored = () =>
      page.evaluate(async () => {
        const { system_config } = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.config.get();
        return {
          colour: system_config.theme_color,
          fontSize: system_config.base_font_size_px,
          room: system_config.live_room_id,
        };
      });
    await expect(colour).toHaveValue("#d4788e", { timeout: 60_000 });
    await expect(root).toHaveCSS("--theme-accent", "#d4788e");

    await colour.fill("#4f9d8f");
    await expect(root).toHaveCSS("--theme-accent", "#4f9d8f");
    await fontSize.fill("48");
    await room.fill("cuj-room-100");
    expect(await stored()).not.toMatchObject({ colour: "#4f9d8f" });

    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator(".toast").getByText("系统设置已保存")).toBeVisible();
    expect(await stored()).toEqual({ colour: "#4f9d8f", fontSize: 48, room: "cuj-room-100" });

    await goToRoute(page, "/settings/tools");
    await expect(page.getByRole("heading", { level: 1, name: "实用工具" })).toBeVisible();
    await expect(root).toHaveCSS("--theme-accent", "#4f9d8f");
    await goToRoute(page, "/settings/system");
    await expect(colour).toHaveValue("#4f9d8f");
    await expect(fontSize).toHaveValue("48");
    await expect(room).toHaveValue("cuj-room-100");
  });

  test("a theme colour that was only tried out is gone once the page is left", async ({ page }) => {
    await openControlledApp(page, "/settings/system");
    const root = page.locator("html");
    const colour = page.getByLabel("主题色", { exact: true });
    await expect(colour).toHaveValue("#d4788e");
    await colour.fill("#4f9d8f");
    await expect(root).toHaveCSS("--theme-accent", "#4f9d8f");

    await goToRoute(page, "/settings/tools");
    await expect(page.getByRole("heading", { level: 1, name: "实用工具" })).toBeVisible();
    await expect(root).toHaveCSS("--theme-accent", "#d4788e");
    await goToRoute(page, "/settings/system");
    await expect(colour).toHaveValue("#d4788e");
    await expect(root).toHaveCSS("--theme-accent", "#d4788e");
  });
});
