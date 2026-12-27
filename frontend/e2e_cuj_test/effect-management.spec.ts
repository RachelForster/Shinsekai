import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  callCount,
  expectHeldCalls,
  failNextCall,
  goToRoute,
  holdCalls,
  openControlledApp,
  releaseCalls,
} from "./controlledApp";

// The preview starts with one scheme that has a colour but no files.
const DEFAULT = "默认特效";
const DEFAULT_COLOR = "#5b8def";

type Row = [file: string, prompt: string];
type Kind = "ambient" | "audio" | "images";
type StoredEffect = {
  ambient_layers: string[];
  ambient_tags: string;
  audio_list: string[];
  audio_tags: string;
  color: string;
  image_tags: string;
  name: string;
};
type PreviewWindow = Window & { __SHINSEKAI_IPC__: { effects: { list: () => Promise<StoredEffect[]> } } };

/** The schemes as the platform has them, which is what a restart would show. */
const storedEffects = (page: Page) =>
  page.evaluate(() => (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.effects.list());
const storedNames = async (page: Page) => (await storedEffects(page)).map((item) => item.name);

/** Waits until the platform has this, and has answered the save that brought it: a read takes as long as a save. */
async function expectStored(page: Page, name: string, expected: Partial<StoredEffect>) {
  await expect
    .poll(async () => (await storedEffects(page)).find((item) => item.name === name), { timeout: 10_000 })
    .toMatchObject(expected);
  await storedEffects(page);
}

const button = (root: Page | Locator, name: string) => root.getByRole("button", { exact: true, name });
/** In the header a tooltip repeats the text of a button in its name. */
const headerButton = (page: Page, name: string) =>
  page.locator(".effect-page__package-actions").getByRole("button", { name });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { exact: true, name });
const toast = (page: Page, text: string) => page.locator(".toast").filter({ hasText: text }).last();
const nameField = (page: Page) => page.getByLabel("方案名称", { exact: true });
const colorField = (page: Page) => page.getByRole("textbox", { name: "方案颜色" });
const effectSelect = (page: Page) => page.locator(".effect-page__group-select").getByRole("combobox");
const autoSaved = (page: Page) => page.getByRole("status").filter({ hasText: "已自动保存" });

const UPLOAD: Record<Kind, string> = { ambient: "上传环境特效", audio: "上传音频", images: "上传图片" };
const section = (page: Page, kind: Kind | "info") => page.locator(`#effect-${kind}`);
const rows = (page: Page, kind: Kind) => section(page, kind).locator(".effect-audio-row, .effect-image-row");
const row = (page: Page, kind: Kind, file: string) => rows(page, kind).filter({ hasText: file });
const prompt = (page: Page, kind: Kind, file: string) => row(page, kind, file).getByRole("textbox");

async function openEffects(page: Page) {
  await openControlledApp(page, "/settings/effects");
  await expect(nameField(page)).toHaveValue(DEFAULT, { timeout: 60_000 });
}

async function openEffect(page: Page, name: string) {
  await expect(effectSelect(page)).toBeEnabled();
  await effectSelect(page).click();
  await page.getByRole("option", { exact: true, name }).click();
  await expect(nameField(page)).toHaveValue(name);
}

async function leavePage(page: Page) {
  await goToRoute(page, "/settings/backgrounds");
  await expect(page.getByRole("heading", { level: 1, name: "背景素材" })).toBeVisible();
}

async function returnTo(page: Page, name: string) {
  await goToRoute(page, "/settings/effects");
  await openEffect(page, name);
}

async function createEffect(page: Page, name: string) {
  await headerButton(page, "新建").click();
  await nameField(page).fill(name);
  await headerButton(page, "创建").click();
  await expect(effectSelect(page)).toHaveText(name);
}

/** Answers the browser's file window that the button opens. */
async function pickFiles(page: Page, opener: Locator, ...names: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await opener.click();
  const files = names.map((name) => ({ buffer: Buffer.from("cuj"), mimeType: "application/octet-stream", name }));
  await (await chooser).setFiles(files);
}

/** Adds files and writes a prompt for each. */
async function addFiles(page: Page, kind: Kind, ...added: Row[]) {
  const before = await rows(page, kind).count();
  await pickFiles(page, button(section(page, kind), UPLOAD[kind]), ...added.map(([file]) => file));
  await expect(rows(page, kind)).toHaveCount(before + added.length);
  for (const [file, text] of added) {
    await prompt(page, kind, file).fill(text);
  }
}

async function expectRows(page: Page, kind: Kind, ...expected: Row[]) {
  await expect(rows(page, kind)).toHaveCount(expected.length);
  for (const [index, [file, text]] of expected.entries()) {
    await expect(rows(page, kind).nth(index)).toContainText(file);
    await expect(rows(page, kind).nth(index).getByRole("textbox")).toHaveValue(text);
  }
}

test.setTimeout(90_000);

test.describe("CUJ: effect management", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("creates a scheme, fills it, and finds it all again after leaving the page", async ({ page }) => {
    await openEffects(page);
    await headerButton(page, "新建").click();
    await expect(nameField(page)).toHaveValue("");
    await nameField(page).fill("雨夜");
    await colorField(page).fill("#336699");
    await headerButton(page, "创建").click();
    await expect(toast(page, "特效方案已保存")).toBeVisible();
    await expect(effectSelect(page)).toHaveText("雨夜");

    await addFiles(page, "images", ["flash.png", "闪电"], ["crack.png", "裂痕"]);
    await pickFiles(page, button(row(page, "images", "crack.png"), "插入音频"), "glass.wav");
    await expect(row(page, "images", "crack.png")).toContainText("glass.wav");
    await addFiles(page, "audio", ["thunder.mp3", "雷声"]);
    await expectStored(page, "雨夜", { audio_tags: "特效 1：雷声\n", image_tags: "图片 1：闪电\n图片 2：裂痕\n" });
    await addFiles(page, "ambient", ["rain.webm", "下雨"]);
    await button(section(page, "ambient"), "保存环境提示词").click();
    await expect(toast(page, "保存环境提示词")).toBeVisible();
    await row(page, "ambient", "rain.webm").getByRole("combobox", { name: "默认层级" }).click();
    await page.getByRole("option", { name: "角色上层" }).click();
    await expectStored(page, "雨夜", { ambient_layers: ["front"], ambient_tags: "环境 1：下雨\n" });

    await leavePage(page);
    await returnTo(page, "雨夜");
    await expect(colorField(page)).toHaveValue("#336699");
    await expectRows(page, "images", ["flash.png", "闪电"], ["crack.png", "裂痕"]);
    await expect(row(page, "images", "crack.png")).toContainText("glass.wav");
    await expect(row(page, "images", "flash.png")).not.toContainText("glass.wav");
    await expectRows(page, "audio", ["thunder.mp3", "雷声"]);
    await expectRows(page, "ambient", ["rain.webm", "下雨"]);
    await expect(row(page, "ambient", "rain.webm").getByRole("combobox")).toHaveText("角色上层");
    await openEffect(page, DEFAULT);
    await expect(colorField(page)).toHaveValue(DEFAULT_COLOR);
    await expect(rows(page, "images")).toHaveCount(0);
  });

  test("refuses a bad name, and an upload creates the new scheme first", async ({ page }) => {
    await openEffects(page);
    await headerButton(page, "新建").click();
    const refusals = [
      ["", "特效方案名称不能为空。"],
      [DEFAULT, `名称「${DEFAULT}」已存在。`],
      ["a/b", "方案名称包含非法路径字符。"],
    ];
    for (const [name, message] of refusals) {
      await nameField(page).fill(name);
      await headerButton(page, "创建").click();
      await expect(page.locator(".field-error")).toHaveText(message);
    }
    expect(await callCount(page, "effects.save")).toBe(0);
    await nameField(page).fill("雨夜");
    await addFiles(page, "audio", ["thunder.mp3", "雷声"]);
    await expect(effectSelect(page)).toHaveText("雨夜");
    await expectStored(page, "雨夜", { audio_tags: "特效 1：雷声\n" });

    await nameField(page).fill("雷雨");
    await nameField(page).press("Escape");
    await expect(nameField(page)).toHaveValue("雨夜");
    await nameField(page).fill("雷雨");
    // The automatic save that the colour starts leaves the name alone.
    await colorField(page).fill("#112233");
    await expectStored(page, "雨夜", { color: "#112233" });
    expect(await storedNames(page)).toEqual([DEFAULT, "雨夜"]);
    await nameField(page).press("Enter");
    await expect(effectSelect(page)).toHaveText("雷雨");
    await expect(colorField(page)).toHaveValue("#112233");
    expect(await storedNames(page)).toEqual([DEFAULT, "雷雨"]);
    await openEffect(page, DEFAULT);
    await openEffect(page, "雷雨");
    await expectRows(page, "audio", ["thunder.mp3", "雷声"]);
  });

  test("keeps text that is typed while a save is running", async ({ page }) => {
    await openEffects(page);
    await headerButton(page, "新建").click();
    await nameField(page).fill("雨夜");
    await holdCalls(page, "effects.save");
    await headerButton(page, "创建").click();
    await expectHeldCalls(page, "effects.save");
    await colorField(page).fill("#112233");
    await releaseCalls(page, "effects.save");
    await expect(effectSelect(page)).toHaveText("雨夜");
    await expect(colorField(page)).toHaveValue("#112233");
    await expectStored(page, "雨夜", { color: "#112233" });

    await addFiles(page, "audio", ["thunder.mp3", ""], ["wind.mp3", ""]);
    await holdCalls(page, "effects.save");
    await prompt(page, "audio", "thunder.mp3").fill("雷声");
    await expectHeldCalls(page, "effects.save");
    await prompt(page, "audio", "wind.mp3").fill("风格：大风");
    await colorField(page).fill("#445566");
    await openEffect(page, DEFAULT);
    await releaseCalls(page, "effects.save");
    await openEffect(page, "雨夜");
    await expect(colorField(page)).toHaveValue("#445566");
    await expectRows(page, "audio", ["thunder.mp3", "雷声"], ["wind.mp3", "风格：大风"]);
    await expectStored(page, "雨夜", { audio_tags: "特效 1：雷声\n特效 2：风格：大风\n", color: "#445566" });
  });

  test("keeps the prompts of the other files when one is deleted", async ({ page }) => {
    await openEffects(page);
    await addFiles(page, "images", ["flash.png", "闪电"], ["crack.png", "风格：裂痕"], ["smoke.png", ""]);
    await pickFiles(page, button(row(page, "images", "crack.png"), "插入音频"), "glass.wav");
    await expect(row(page, "images", "crack.png")).toContainText("glass.wav");
    await button(row(page, "images", "flash.png"), "删除").click();
    await expectRows(page, "images", ["crack.png", "风格：裂痕"], ["smoke.png", ""]);
    await expect(row(page, "images", "crack.png")).toContainText("glass.wav");

    await addFiles(page, "audio", ["thunder.mp3", "雷声"], ["wind.mp3", ""], ["bell.wav", "风格：钟声"]);
    await row(page, "audio", "thunder.mp3").getByRole("checkbox").check();
    const question = dialog(page, "删除选中音频");
    await button(section(page, "audio"), "删除选中音频").click();
    await expect(question).toContainText("确认删除选中的 1 个音频？");
    await button(question, "取消").click();
    await expect(rows(page, "audio")).toHaveCount(3);
    expect(await callCount(page, "effects.deleteAudio")).toBe(0);
    await button(section(page, "audio"), "删除选中音频").click();
    await button(question, "删除").click();
    await expectRows(page, "audio", ["wind.mp3", ""], ["bell.wav", "风格：钟声"]);
    const image_tags = "图片 1：风格：裂痕\n图片 2：\n";
    await expectStored(page, DEFAULT, { audio_tags: "特效 1：\n特效 2：风格：钟声\n", image_tags });

    await leavePage(page);
    await returnTo(page, DEFAULT);
    await expectRows(page, "images", ["crack.png", "风格：裂痕"], ["smoke.png", ""]);
    await expect(row(page, "images", "smoke.png")).not.toContainText("glass.wav");
    await expectRows(page, "audio", ["wind.mp3", ""], ["bell.wav", "风格：钟声"]);
    await button(section(page, "audio"), "清空全部音频").click();
    await expect(dialog(page, "清空全部音频")).toContainText("确认删除全部 2 个音频？");
    await button(dialog(page, "清空全部音频"), "删除").click();
    await expect(rows(page, "audio")).toHaveCount(0);
    await expect(rows(page, "images")).toHaveCount(2);
    await expectStored(page, DEFAULT, { audio_list: [], audio_tags: "", image_tags });
  });

  test("gives several pictures the same sound", async ({ page }) => {
    await openEffects(page);
    await addFiles(page, "images", ["flash.png", "闪电"], ["crack.png", "裂痕"], ["smoke.png", "烟雾"]);
    await expect(button(section(page, "images"), "批量插入音频")).toBeDisabled();
    await section(page, "images").getByLabel("全选图片").check();
    await row(page, "images", "crack.png").getByRole("checkbox").uncheck();
    await pickFiles(page, button(section(page, "images"), "批量插入音频"), "boom.wav");
    await expect(toast(page, "已为 2 张图片绑定音频")).toBeVisible();
    await expect(row(page, "images", "flash.png")).toContainText("boom.wav");
    await expect(row(page, "images", "smoke.png")).toContainText("boom.wav");
    await expect(row(page, "images", "crack.png")).not.toContainText("boom.wav");
    await expectRows(page, "images", ["flash.png", "闪电"], ["crack.png", "裂痕"], ["smoke.png", "烟雾"]);
  });

  test("asks before a scheme is deleted, and cancel changes nothing", async ({ page }) => {
    await openEffects(page);
    await createEffect(page, "雨夜");
    const question = dialog(page, "删除特效方案");
    await button(section(page, "info"), "删除").click();
    await expect(question).toContainText("确认删除特效方案「雨夜」？");
    await button(question, "取消").click();
    await expect(question).toBeHidden();
    await expect(nameField(page)).toHaveValue("雨夜");
    expect(await callCount(page, "effects.delete")).toBe(0);
    expect(await storedNames(page)).toEqual([DEFAULT, "雨夜"]);

    await button(section(page, "info"), "删除").click();
    await button(question, "删除").click();
    await expect(toast(page, "特效方案已删除")).toBeVisible();
    await expect(effectSelect(page)).toHaveText(DEFAULT);
    await expect(nameField(page)).toHaveValue(DEFAULT);
    expect(await storedNames(page)).toEqual([DEFAULT]);
  });

  test("exports a scheme and imports a package next to it", async ({ page }) => {
    await openEffects(page);
    await headerButton(page, "导出").click();
    await expect(toast(page, "特效方案已导出")).toContainText(`${DEFAULT}.ef`);
    await pickFiles(page, headerButton(page, "导入"), "storm.ef");
    await expect(toast(page, "已导入 1 个特效方案")).toBeVisible();
    await expect(nameField(page)).toHaveValue("storm");
    await addFiles(page, "audio", ["thunder.mp3", "雷声"]);
    await openEffect(page, DEFAULT);
    await expect(rows(page, "audio")).toHaveCount(0);
    await openEffect(page, "storm");
    await expectRows(page, "audio", ["thunder.mp3", "雷声"]);
  });

  test("keeps text typed during an upload that ends on another page", async ({ page }) => {
    await openEffects(page);
    await addFiles(page, "audio", ["thunder.mp3", ""]);
    await holdCalls(page, "effects.uploadAudio");
    await pickFiles(page, button(section(page, "audio"), "上传音频"), "wind.mp3");
    await expectHeldCalls(page, "effects.uploadAudio");
    await prompt(page, "audio", "thunder.mp3").fill("风格：雷声");
    await colorField(page).fill("#112233");
    await leavePage(page);
    await releaseCalls(page, "effects.uploadAudio");
    await expect(toast(page, "上传音频")).toBeVisible();
    await expectStored(page, DEFAULT, { audio_tags: "特效 1：风格：雷声\n特效 2：\n", color: "#112233" });
    await returnTo(page, DEFAULT);
    await expect(colorField(page)).toHaveValue("#112233");
    await expectRows(page, "audio", ["thunder.mp3", "风格：雷声"], ["wind.mp3", ""]);
  });

  test("saves text that was typed right before the page was left", async ({ page }) => {
    await openEffects(page);
    await addFiles(page, "images", ["flash.png", "闪电"]);
    await colorField(page).fill("#112233");
    await leavePage(page);
    await expectStored(page, DEFAULT, { color: "#112233", image_tags: "图片 1：闪电\n" });
    await returnTo(page, DEFAULT);
    await expect(colorField(page)).toHaveValue("#112233");
    await expectRows(page, "images", ["flash.png", "闪电"]);
  });

  test("shows typed text when the page is opened again before it is saved", async ({ page }) => {
    await openEffects(page);
    await holdCalls(page, "effects.save");
    await colorField(page).fill("#112233");
    await leavePage(page);
    await expectHeldCalls(page, "effects.save");
    await returnTo(page, DEFAULT);
    await expect(colorField(page)).toHaveValue("#112233");
    await releaseCalls(page, "effects.save");
    await expectStored(page, DEFAULT, { color: "#112233" });
    await expect(colorField(page)).toHaveValue("#112233");
  });

  test("shows new files when the page is opened again before their upload ends", async ({ page }) => {
    await openEffects(page);
    await holdCalls(page, "effects.uploadAudio");
    await pickFiles(page, button(section(page, "audio"), "上传音频"), "wind.mp3");
    await expectHeldCalls(page, "effects.uploadAudio");
    await leavePage(page);
    await returnTo(page, DEFAULT);
    await releaseCalls(page, "effects.uploadAudio");
    await expect(toast(page, "上传音频")).toBeVisible();
    await expectRows(page, "audio", ["wind.mp3", ""]);
  });

  test("says when an upload or a save fails, and works on the next try", async ({ page }) => {
    await openEffects(page);
    await failNextCall(page, "effects.uploadImages", "磁盘已满");
    await pickFiles(page, button(section(page, "images"), "上传图片"), "flash.png");
    await expect(toast(page, "磁盘已满")).toContainText("上传图片");
    await expect(rows(page, "images")).toHaveCount(0);
    await addFiles(page, "images", ["flash.png", "闪电"]);
    await expectStored(page, DEFAULT, { image_tags: "图片 1：闪电\n" });

    await failNextCall(page, "effects.save", "文件被占用");
    await colorField(page).fill("#112233");
    await expect(toast(page, "文件被占用")).toContainText("保存失败");
    await expect(colorField(page)).toHaveValue("#112233");
    await expectStored(page, DEFAULT, { color: DEFAULT_COLOR });
    await headerButton(page, "重试").click();
    await expect(autoSaved(page)).toBeVisible();
    await expectStored(page, DEFAULT, { color: "#112233" });
  });

  test("exports and deletes several schemes at once and leaves the rest alone", async ({ page }) => {
    await openEffects(page);
    await pickFiles(page, headerButton(page, "导入"), "storm.ef", "snow.ef", "fire.ef");
    await expect(nameField(page)).toHaveValue("fire");
    await headerButton(page, "批量管理").click();
    const batch = dialog(page, "批量管理特效组");
    const tick = (name: string) => batch.getByRole("checkbox", { name: `选择「${name}」` });
    await batch.getByRole("checkbox", { name: "全选" }).check();
    await expect(batch.getByText("已选 4 / 4")).toBeVisible();
    await tick(DEFAULT).uncheck();
    await tick("fire").uncheck();
    await button(batch, "导出 (2)").click();
    await expect(toast(page, "已导出 2 项")).toBeVisible();
    const question = dialog(page, "批量删除 2 个特效组");
    await button(batch, "删除 (2)").click();
    await expect(question).toContainText("storm, snow");
    await button(question, "取消").click();
    expect(await storedNames(page)).toHaveLength(4);
    // One of the two cannot be deleted: it stays, is marked, and can be tried again.
    await failNextCall(page, "effects.delete", "文件被占用");
    await button(batch, "删除 (2)").click();
    await button(question, "删除").click();
    await expect(toast(page, "删除失败")).toContainText("成功删除 1 项，失败 1 项。");
    await expect(batch.getByRole("row", { name: "storm" })).toContainText("未完成");
    await expect(tick("snow")).toHaveCount(0);
    await button(batch, "删除 (1)").click();
    await button(dialog(page, "批量删除 1 个特效组"), "删除").click();
    await expect(toast(page, "已删除 1 项")).toBeVisible();
    expect(await storedNames(page)).toEqual([DEFAULT, "fire"]);
  });
});

test.describe("CUJ: effect management on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  const list = (page: Page) => page.getByRole("list", { name: "特效管理" });
  const cards = (page: Page) => list(page).getByRole("button");
  const card = (page: Page, name: string) => cards(page).filter({ hasText: name });
  const screenTitle = (page: Page) => page.getByRole("heading", { level: 1 });

  test.beforeEach(async ({ page }) => {
    await openControlledApp(page, "/settings/effects");
    await expect(cards(page)).toHaveText([`${DEFAULT}0 张图片 · 0 个音效`], { timeout: 60_000 });
    await expect(nameField(page)).toBeHidden();
  });

  test("shows one scheme on a screen of its own, and back returns to the list", async ({ page }) => {
    await card(page, DEFAULT).click();
    await expect(screenTitle(page)).toHaveText(DEFAULT);
    await expect(nameField(page)).toHaveValue(DEFAULT);
    await expect(list(page)).toHaveCount(0);
    await addFiles(page, "images", ["flash.png", "闪电"]);
    await addFiles(page, "audio", ["thunder.mp3", "雷声"]);

    await button(page, "特效").click();
    await expect(cards(page)).toHaveText([`${DEFAULT}1 张图片 · 1 个音效`]);
    await expect(nameField(page)).toBeHidden();
    await card(page, DEFAULT).click();
    await expectRows(page, "images", ["flash.png", "闪电"]);
    await expectRows(page, "audio", ["thunder.mp3", "雷声"]);
    // The phone's own back button does the same.
    await page.goBack();
    await expect(card(page, DEFAULT)).toBeVisible();
    await expect(nameField(page)).toBeHidden();
  });

  test("adds a scheme with the round button, and deletes several from the list", async ({ page }) => {
    const startNew = async () => {
      await button(page, "添加特效").click();
      await button(dialog(page, "添加特效"), "新建特效方案").click();
      await expect(screenTitle(page)).toHaveText("新建特效方案");
      await expect(nameField(page)).toHaveValue("");
    };
    // Going back drops a scheme that was not created.
    await startNew();
    await nameField(page).fill("不要了");
    await button(page, "特效").click();
    await expect(cards(page)).toHaveCount(1);

    for (const name of ["雨夜", "雪天"]) {
      await startNew();
      await nameField(page).fill(name);
      await button(page, "创建").click();
      await expect(screenTitle(page)).toHaveText(name);
      await button(page, "特效").click();
      await expect(card(page, name)).toBeVisible();
    }
    expect(await storedNames(page)).toEqual([DEFAULT, "雨夜", "雪天"]);

    await button(page, "批量管理").click();
    const batch = dialog(page, "批量管理特效组");
    await batch.getByRole("checkbox", { name: "选择「雨夜」" }).click();
    await batch.getByRole("checkbox", { name: `选择「${DEFAULT}」` }).click();
    await button(batch, "删除 (2)").click();
    await button(dialog(page, "批量删除 2 个特效组"), "删除").click();
    await expect(batch.getByRole("checkbox")).toHaveCount(1);
    await batch.getByRole("button", { name: "关闭" }).first().click();
    await expect(cards(page)).toHaveText(["雪天0 张图片 · 0 个音效"]);
  });

  test("deletes the open scheme from its menu, after asking", async ({ page }) => {
    await card(page, DEFAULT).click();
    const question = dialog(page, "删除特效方案");
    const choose = async () => {
      await button(page, "更多操作").click();
      await button(dialog(page, DEFAULT), "删除特效方案").click();
      await expect(question).toContainText(`确认删除特效方案「${DEFAULT}」？`);
    };
    await choose();
    await button(question, "取消").click();
    await expect(screenTitle(page)).toHaveText(DEFAULT);
    expect(await storedNames(page)).toEqual([DEFAULT]);
    await choose();
    await button(question, "删除").click();
    await expect(page.getByText("点击「添加特效」新建方案，或导入特效包。")).toBeVisible();
    await expect(button(page, "添加特效")).toBeVisible();
    expect(await storedNames(page)).toEqual([]);
  });
});
