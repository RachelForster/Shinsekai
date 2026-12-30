import { expect, test, type Page } from "@playwright/test";

import { goToRoute, openControlledApp } from "./controlledApp";

test.setTimeout(90_000);

/** One of the page's lists: it shows the current choice and opens to the others. */
function list(page: Page, label: string) {
  return page
    .locator(".field-row")
    .filter({ has: page.getByText(label, { exact: true }) })
    .getByRole("combobox");
}

async function pick(page: Page, label: string, option: string) {
  await list(page, label).click();
  await page.getByRole("option", { exact: true, name: option }).click();
  await expect(list(page, label)).toHaveText(option);
}

const button = (page: Page, name: string) => page.getByRole("button", { exact: true, name });
const log = (page: Page) => page.getByRole("textbox", { exact: true, name: "日志" });
const query = (page: Page) => page.getByRole("textbox", { name: "搜索词或 URL" });
const task = (page: Page) => page.locator(".task-progress");
const workDir = (page: Page) => page.getByRole("textbox", { exact: true, name: "工作目录" });

async function saveSettings(page: Page) {
  await button(page, "保存翻唱流水线配置").click();
  await expect(page.locator(".toast").getByText("保存翻唱流水线配置")).toBeVisible();
}

test.describe("CUJ: music cover pipeline", () => {
  test.beforeEach(async ({ page }) => {
    await openControlledApp(page, "/settings/music-cover");
    await expect(workDir(page)).toHaveValue("./data/music_cover", { timeout: 60_000 });
  });

  test("saves music cover toolchain configuration", async ({ page }) => {
    const device = page.getByRole("textbox", { exact: true, name: "device" });
    const pitch = page.getByRole("spinbutton", { name: "变调 pitch（半音）" });
    await expect(device).toHaveValue("cuda:0");
    await workDir(page).fill("./data/music_cover_cuj");
    await device.fill("cuda:1");
    await pick(page, "模型版本", "v1");
    await pick(page, "音高 method", "harvest");
    await pitch.fill("3");
    await saveSettings(page);

    await goToRoute(page, "/settings/tools");
    await expect(page.getByRole("heading", { level: 1, name: "实用工具" })).toBeVisible();
    await goToRoute(page, "/settings/music-cover");
    await expect(workDir(page)).toHaveValue("./data/music_cover_cuj");
    await expect(device).toHaveValue("cuda:1");
    await expect(list(page, "模型版本")).toHaveText("v1");
    await expect(list(page, "音高 method")).toHaveText("harvest");
    await expect(pitch).toHaveValue("3");
  });

  test("searches for a source track and runs the pipeline", async ({ page }) => {
    await workDir(page).fill("./data/music_cover_cuj");
    await saveSettings(page);
    await pick(page, "来源", "完整 URL");
    await query(page).fill("https://example.test/song.mp3");

    await button(page, "预览搜索结果").click();
    await expect(log(page)).toHaveValue(/source=url\nquery=https:\/\/example\.test\/song\.mp3\n1\. /);

    await page.getByRole("slider", { name: /^选用第/ }).fill("2");
    await button(page, "执行完整流水线").click();
    await expect(task(page)).toContainText("100%");
    await expect(log(page)).toHaveValue(/source=url\nquery=https:\/\/example\.test\/song\.mp3\npick_index=2\n/);
    await expect(log(page)).toHaveValue(/skip_rvc=false/);
    await expect(page.getByText("./data/music_cover_cuj/preview/final_mix.wav")).toBeVisible();
  });

  test("runs the pipeline in skip-RVC mode", async ({ page }) => {
    await pick(page, "来源", "Bilibili");
    await query(page).fill("preview song");
    await page.getByRole("checkbox", { name: /^跳过 RVC/ }).check();
    await button(page, "执行完整流水线").click();

    await expect(task(page)).toContainText("100%");
    await expect(log(page)).toHaveValue(/source=bilibili\nquery=preview song\n/);
    await expect(log(page)).toHaveValue(/skip_rvc=true/);
  });
});
