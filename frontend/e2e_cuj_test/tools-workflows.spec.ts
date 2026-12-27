import { expect, test, type Page } from "@playwright/test";

import { openControlledApp } from "./controlledApp";

test.setTimeout(90_000);

/** Crop and cut-out have fields of the same names, so each is found by its heading. */
function tool(page: Page, title: string) {
  const group = page.locator(".tool-group").filter({ has: page.getByRole("heading", { name: title }) });
  return {
    group,
    input: group.getByRole("textbox", { name: "输入目录" }),
    output: group.getByRole("textbox", { name: "输出目录（可空）" }),
  };
}

async function expectDone(page: Page, folder: string) {
  await expect(page.locator(".tools-page__output")).toHaveValue(new RegExp(`${folder}(?![\\w/])`));
  await expect(page.locator(".task-progress")).toContainText("100%");
}

test.describe("CUJ: tools workflows", () => {
  test.beforeEach(async ({ page }) => {
    await openControlledApp(page, "/settings/tools");
    await expect(page.getByRole("heading", { level: 1, name: "实用工具" })).toBeVisible({ timeout: 60_000 });
  });

  test("generates sprite prompts and uses them for sprite generation", async ({ page }) => {
    const prompts = page.getByRole("textbox", { name: "立绘提示词，一行一个" });
    const gallery = page.locator(".tool-gallery__item");
    await expect(page.getByText("暂无已生成立绘")).toBeVisible();
    await page.getByRole("spinbutton", { name: "生成立绘数量" }).fill("2");
    await page.getByRole("button", { name: "生成立绘提示词" }).click();
    await expect(prompts).toHaveValue(/pose 1.*\n.*pose 2/);

    await page.getByRole("textbox", { name: /^参考图片/ }).fill("/home/shinsekai/project/assets/ref.png");
    await page.getByRole("textbox", { name: "输出目录，默认可留空" }).fill("output/cuj-sprites");
    await page.getByRole("button", { name: "批量生成立绘" }).click();
    await expectDone(page, "output/cuj-sprites");
    await expect(gallery).toHaveText([/output\/cuj-sprites\/sprite_001\.png/, /output\/cuj-sprites\/sprite_002\.png/]);

    // The prompts in the field are the ones used, also after a line was taken out.
    await prompts.fill("Make the character wave.");
    await page.getByRole("button", { name: "批量生成立绘" }).click();
    await expect(gallery).toHaveCount(1);
  });

  test("crops sprites into the given folder, or into one named after the share that stays", async ({ page }) => {
    const { group, input, output } = tool(page, "批量裁剪立绘");
    const crop = group.getByRole("button", { name: "确认裁剪" });
    await input.fill("assets/sprites");
    await output.fill("output/cuj-crop");
    await group.getByRole("spinbutton", { name: "保留上半部分比例" }).fill("0.5");
    await crop.click();
    await expectDone(page, "output/cuj-crop");

    await output.fill("");
    await crop.click();
    await expectDone(page, "assets/sprites/cropped_upper_0.5");
  });

  test("removes sprite backgrounds in batch", async ({ page }) => {
    const { group, input, output } = tool(page, "批量抠出立绘");
    await input.fill("assets/sprites");
    await output.fill("output/cuj-rmbg");
    await group.getByRole("button", { name: "确认处理" }).click();
    await expectDone(page, "output/cuj-rmbg");
  });
});
