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

// The preview starts with one group: a picture whose tag has no number in front, as old data has it, and a track.
const ROOM = "默认房间";
const ROOM_IMAGE: Row = ["shinsekai.png", "室内、默认、夜晚"];
const ROOM_TRACK: Row = ["quiet-night.mp3", "安静、夜晚"];
const IMAGE_TAGS_TITLE = "批量编辑背景图片标注";
const TRACK_TAGS_TITLE = "批量编辑背景音乐标注";

type Row = [file: string, tag: string];
type StoredGroup = { bg_tags: string; bgm_list: string[]; bgm_tags: string; name: string; sprites: { path: string }[] };
type PreviewWindow = Window & { __SHINSEKAI_IPC__: { backgrounds: { list: () => Promise<StoredGroup[]> } } };

/** The groups as the platform has them, which is what a restart would show. */
const storedGroups = (page: Page) =>
  page.evaluate(() => (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.backgrounds.list());
const storedNames = async (page: Page) => (await storedGroups(page)).map((item) => item.name);

/** Waits until the platform has this, and has answered the save that brought it: a read takes as long as a save. */
async function expectStored(page: Page, name: string, expected: Partial<StoredGroup>) {
  await expect
    .poll(async () => (await storedGroups(page)).find((item) => item.name === name), { timeout: 10_000 })
    .toMatchObject(expected);
  await storedGroups(page);
}

const button = (root: Page | Locator, name: string) => root.getByRole("button", { exact: true, name });
/** In the header a tooltip repeats the text of a button in its name. */
const headerButton = (page: Page, name: string) =>
  page.locator(".background-page__package-actions").getByRole("button", { name });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { exact: true, name });
const toast = (page: Page, text: string) => page.locator(".toast").filter({ hasText: text }).last();
const nameField = (page: Page) => page.getByLabel("名称", { exact: true });
const folderField = (page: Page) => page.getByLabel("资源目录", { exact: true });
const groupSelect = (page: Page) => page.locator(".background-page__group-select").getByRole("combobox");
const images = (page: Page) => page.locator(".background-images-section");
const imageCards = (page: Page) => images(page).locator(".image-asset-card");
const music = (page: Page) => page.locator(".background-music-section");
const tracks = (page: Page) => music(page).getByRole("listitem");
const track = (page: Page, file: string) => tracks(page).filter({ hasText: file });
const trackTag = (page: Page, file: string) => track(page, file).getByLabel("标签描述");

async function openBackgrounds(page: Page) {
  await openControlledApp(page, "/settings/backgrounds");
  await expect(nameField(page)).toHaveValue(ROOM, { timeout: 60_000 });
}

async function openGroup(page: Page, group: string) {
  await expect(groupSelect(page)).toBeEnabled();
  await groupSelect(page).click();
  await page.getByRole("option", { exact: true, name: group }).click();
  await expect(nameField(page)).toHaveValue(group);
}

async function leavePage(page: Page) {
  await goToRoute(page, "/settings/effects");
  await expect(page.getByRole("heading", { name: "特效管理" })).toBeVisible();
}

async function returnTo(page: Page, group: string) {
  await goToRoute(page, "/settings/backgrounds");
  await openGroup(page, group);
}

/** Answers the browser's file window that the button opens. */
async function pickFiles(page: Page, opener: Locator, ...names: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await opener.click();
  const files = names.map((name) => ({ buffer: Buffer.from("cuj"), mimeType: "application/octet-stream", name }));
  await (await chooser).setFiles(files);
}

const pickImages = (page: Page, ...names: string[]) => pickFiles(page, button(page, "上传背景"), ...names);
const pickMusic = (page: Page, ...names: string[]) => pickFiles(page, button(page, "上传音乐"), ...names);

async function addImages(page: Page, ...names: string[]) {
  const before = await imageCards(page).count();
  await pickImages(page, ...names);
  await expect(imageCards(page)).toHaveCount(before + names.length);
}

async function addMusic(page: Page, ...names: string[]) {
  const before = await tracks(page).count();
  await pickMusic(page, ...names);
  await expect(tracks(page)).toHaveCount(before + names.length);
}

async function tagImage(page: Page, file: string, tag: string) {
  await imageCards(page).filter({ hasText: file }).click();
  await images(page).getByLabel("标签描述").fill(tag);
}

async function writeAllTags(page: Page, section: Locator, title: string, tags: string) {
  await button(section, "批量标注").click();
  await dialog(page, title).getByRole("textbox").fill(tags);
  await button(dialog(page, title), "确定").click();
  await expect(dialog(page, title)).toBeHidden();
}

/** All pictures in their order, each with nothing but its number, file name and tag. */
const expectImages = (page: Page, ...rows: Row[]) =>
  expect(imageCards(page)).toHaveText(rows.map(([file, tag], index) => `${index + 1}${file}${tag}`));

async function expectTracks(page: Page, ...rows: Row[]) {
  await expect(tracks(page)).toHaveCount(rows.length);
  for (const [index, [file, tag]] of rows.entries()) {
    await expect(tracks(page).nth(index)).toContainText(file);
    await expect(tracks(page).nth(index).getByLabel("标签描述")).toHaveValue(tag);
  }
}

test.setTimeout(90_000);

test.describe("CUJ: background management", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("creates a group, fills it, and finds it all again after leaving the page", async ({ page }) => {
    await openBackgrounds(page);
    await headerButton(page, "新建").click();
    await expect(nameField(page)).toHaveValue("");
    await expect(button(page, "上传背景")).toBeDisabled();
    await nameField(page).fill("海边小镇");
    await folderField(page).fill("seaside");
    await headerButton(page, "创建").click();
    await expect(toast(page, "背景已保存")).toBeVisible();
    await expect(groupSelect(page)).toHaveText("海边小镇");
    await addImages(page, "harbour.png", "beach.jpg");
    await tagImage(page, "harbour.png", "码头、清晨");
    await tagImage(page, "beach.jpg", "沙滩、黄昏");
    await addMusic(page, "waves.mp3");
    await trackTag(page, "waves.mp3").fill("海浪、舒缓");
    const bg_tags = "场景 1：码头、清晨\n场景 2：沙滩、黄昏\n";
    await expectStored(page, "海边小镇", { bg_tags, bgm_tags: "音乐 1：海浪、舒缓\n" });
    await leavePage(page);
    await returnTo(page, "海边小镇");
    await expect(folderField(page)).toHaveValue("seaside");
    await expectImages(page, ["harbour.png", "码头、清晨"], ["beach.jpg", "沙滩、黄昏"]);
    await expectTracks(page, ["waves.mp3", "海浪、舒缓"]);
    await openGroup(page, ROOM);
    await expectImages(page, ROOM_IMAGE);
    await expectTracks(page, ROOM_TRACK);
  });

  test("refuses an empty or taken name, and renames only when that is confirmed", async ({ page }) => {
    await openBackgrounds(page);
    await headerButton(page, "新建").click();
    await headerButton(page, "创建").click();
    await expect(page.locator(".field-error")).toHaveText("背景名称不能为空。");
    await nameField(page).fill(ROOM);
    await headerButton(page, "创建").click();
    await expect(page.locator(".field-error")).toHaveText(`名称「${ROOM}」已存在。`);
    await headerButton(page, "取消").click();
    await expect(nameField(page)).toHaveValue(ROOM);
    await nameField(page).fill("旧书店");
    await nameField(page).press("Escape");
    await expect(nameField(page)).toHaveValue(ROOM);
    await nameField(page).fill("旧书店");
    // The automatic save that the tag starts leaves the name alone.
    await trackTag(page, "quiet-night.mp3").fill("钢琴");
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：钢琴\n" });
    expect(await storedNames(page)).toEqual([ROOM]);
    await button(page, "确认: 名称").click();
    await expect(groupSelect(page)).toHaveText("旧书店");
    await leavePage(page);
    await returnTo(page, "旧书店");
    expect(await storedNames(page)).toEqual(["旧书店"]);
    await expectImages(page, ROOM_IMAGE);
    await expectTracks(page, ["quiet-night.mp3", "钢琴"]);
  });

  test("writes the tags of all pictures and tracks at once", async ({ page }) => {
    await openBackgrounds(page);
    await tagImage(page, "shinsekai.png", "室内");
    await addImages(page, "street.png");
    await addMusic(page, "rain.ogg");
    const tagsDialog = dialog(page, IMAGE_TAGS_TITLE);
    await button(images(page), "批量标注").click();
    await expect(tagsDialog.getByRole("textbox")).toHaveValue("场景 1：室内\n场景 2：\n");
    await tagsDialog.getByRole("textbox").fill("场景 1：不要\n场景 2：不要\n");
    await button(tagsDialog, "取消").click();
    await expectImages(page, ["shinsekai.png", "室内"], ["street.png", ""]);
    const written = { bg_tags: "场景 1：客厅\n场景 2：街道、雨天\n", bgm_tags: "音乐 1：钢琴\n音乐 2：雨声\n" };
    await writeAllTags(page, images(page), IMAGE_TAGS_TITLE, written.bg_tags);
    await writeAllTags(page, music(page), TRACK_TAGS_TITLE, written.bgm_tags);
    await expectStored(page, ROOM, written);
    await leavePage(page);
    await returnTo(page, ROOM);
    await expectImages(page, ["shinsekai.png", "客厅"], ["street.png", "街道、雨天"]);
    await expectTracks(page, ["quiet-night.mp3", "钢琴"], ["rain.ogg", "雨声"]);
  });

  test("keeps the tags that are there when files are added", async ({ page }) => {
    await openBackgrounds(page);
    // Neither the old tag of the picture nor one that is typed in the dialog ends with a line break.
    await writeAllTags(page, music(page), TRACK_TAGS_TITLE, "音乐 1：安静、钢琴");
    await expect(toast(page, "背景已保存")).toBeVisible();
    await addImages(page, "street.png");
    await addMusic(page, "rain.ogg");
    await expectImages(page, ROOM_IMAGE, ["street.png", ""]);
    await expectTracks(page, ["quiet-night.mp3", "安静、钢琴"], ["rain.ogg", ""]);
  });

  test("keeps the whole tag of the other pictures and tracks when one is deleted", async ({ page }) => {
    await openBackgrounds(page);
    await addImages(page, "street.png", "harbour.png", "painting.png");
    await addMusic(page, "rain.ogg", "jazz.mp3", "folk.wav");
    // Some rows have no number in front, some have a colon of their own.
    const bg_tags = "场景 1：室内\n街道\n场景 3：码头\n场景 4：风格：油画\n";
    const bgm_tags = "音乐 1：安静\n雨声\n音乐 3：风格：爵士\n民谣\n";
    await writeAllTags(page, images(page), IMAGE_TAGS_TITLE, bg_tags);
    await expectStored(page, ROOM, { bg_tags });
    await writeAllTags(page, music(page), TRACK_TAGS_TITLE, bgm_tags);
    await expectStored(page, ROOM, { bg_tags, bgm_tags });
    await imageCards(page).filter({ hasText: "harbour.png" }).click();
    await button(images(page), "移除").click();
    await button(dialog(page, "移除"), "移除").click();
    await expect(imageCards(page)).toHaveCount(3);
    await button(track(page, "quiet-night.mp3"), "移除 quiet-night.mp3").click();
    await button(dialog(page, "移除"), "移除").click();
    await expect(tracks(page)).toHaveCount(3);

    for (const isReopened of [false, true]) {
      if (isReopened) {
        await leavePage(page);
        await returnTo(page, ROOM);
      }
      await expectImages(page, ["shinsekai.png", "室内"], ["street.png", "街道"], ["painting.png", "风格：油画"]);
      await expectTracks(page, ["rain.ogg", "雨声"], ["jazz.mp3", "风格：爵士"], ["folk.wav", "民谣"]);
    }
    await track(page, "rain.ogg").getByRole("checkbox").check();
    await track(page, "folk.wav").getByRole("checkbox").check();
    await button(music(page), "批量删除已选 BGM").click();
    await button(dialog(page, "批量删除已选 BGM"), "删除").click();
    await expectTracks(page, ["jazz.mp3", "风格：爵士"]);
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：风格：爵士\n" });
  });

  test("adds and deletes background music from a background", async ({ page }) => {
    await openBackgrounds(page);
    await pickMusic(page, "cuj-track.mp3");
    await expect(toast(page, "上传音乐")).toBeVisible();
    await expectTracks(page, ROOM_TRACK, ["cuj-track.mp3", ""]);
    await button(track(page, "cuj-track.mp3"), "移除 cuj-track.mp3").click();
    await button(dialog(page, "移除"), "移除").click();
    await expectTracks(page, ROOM_TRACK);
    await expectStored(page, ROOM, { bgm_list: ["data/bgm/room/quiet-night.mp3"] });
  });

  test("asks before anything is deleted, and cancel changes nothing", async ({ page }) => {
    await openBackgrounds(page);
    await addImages(page, "street.png");
    await addMusic(page, "rain.ogg");
    await track(page, "rain.ogg").getByRole("checkbox").check();
    const before = await storedGroups(page);
    const deleteGroup = button(page.locator("#background-info"), "删除");
    const questions: [opener: Locator, title: string, text: string][] = [
      [button(images(page), "移除"), "移除", "删除背景图片 #1「shinsekai.png」"],
      [button(images(page), "删除所有"), "删除所有", "删除全部 2 张背景图片"],
      [button(track(page, "rain.ogg"), "移除 rain.ogg"), "移除", "删除 BGM #2「rain.ogg」"],
      [button(music(page), "批量删除已选 BGM"), "批量删除已选 BGM", "删除已选的 1 条 BGM"],
      [button(music(page), "删除所有"), "删除所有", "删除全部 2 条背景音乐"],
      [deleteGroup, "删除背景", `确认删除背景组「${ROOM}」？`],
    ];
    for (const [opener, title, text] of questions) {
      await opener.click();
      await expect(dialog(page, title)).toContainText(text);
      await button(dialog(page, title), "取消").click();
      await expect(dialog(page, title)).toBeHidden();
    }
    for (const call of ["delete", "deleteAllBgm", "deleteAllImages", "deleteBgm", "deleteImage"]) {
      expect(await callCount(page, `backgrounds.${call}`), call).toBe(0);
    }
    expect(await storedGroups(page)).toEqual(before);
    await expect(imageCards(page)).toHaveCount(2);
    await button(images(page), "删除所有").click();
    await button(dialog(page, "删除所有"), "删除").click();
    await expect(images(page).getByText("暂无背景图片")).toBeVisible();
    await expect(tracks(page)).toHaveCount(2);
    await button(music(page), "删除所有").click();
    await button(dialog(page, "删除所有"), "删除").click();
    await expect(music(page).getByText("暂无 BGM")).toBeVisible();
    await expectStored(page, ROOM, { bg_tags: "", bgm_list: [], bgm_tags: "", sprites: [] });
    await deleteGroup.click();
    await button(dialog(page, "删除背景"), "删除").click();
    await expect(page.getByText("新建背景组后可在模板中引用。")).toBeVisible();
    expect(await storedNames(page)).toEqual([]);
  });

  test("exports a group and imports packages next to it", async ({ page }) => {
    await openBackgrounds(page);
    await headerButton(page, "导出").click();
    await expect(toast(page, "导出完成")).toContainText(`${ROOM}.bg`);
    await pickFiles(page, headerButton(page, "导入"), "seaside.bg", "forest.bg");
    await expect(toast(page, "导入 2 个背景组")).toBeVisible();
    // The last one is opened.
    await expect(nameField(page)).toHaveValue("Imported Background 2");
    await expect(folderField(page)).toHaveValue("forest_bg");
    await openGroup(page, "Imported Background 1");
    await expect(folderField(page)).toHaveValue("seaside_bg");
    await openGroup(page, ROOM);
    await expectImages(page, ROOM_IMAGE);
    await expectTracks(page, ROOM_TRACK);
  });

  test("keeps a tag typed during an upload that ends on another page", async ({ page }) => {
    await openBackgrounds(page);
    await holdCalls(page, "backgrounds.uploadImages");
    await pickImages(page, "street.png", "harbour.png");
    await expectHeldCalls(page, "backgrounds.uploadImages");
    await trackTag(page, "quiet-night.mp3").fill("风格：爵士");
    await leavePage(page);
    await releaseCalls(page, "backgrounds.uploadImages");
    await expect(toast(page, "上传背景")).toBeVisible();
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：风格：爵士\n" });
    await returnTo(page, ROOM);
    await expectImages(page, ROOM_IMAGE, ["street.png", ""], ["harbour.png", ""]);
    await expectTracks(page, ["quiet-night.mp3", "风格：爵士"]);
  });

  test("shows new pictures and a typed tag when the page is opened again before the upload ends", async ({ page }) => {
    await openBackgrounds(page);
    await holdCalls(page, "backgrounds.uploadImages");
    await pickImages(page, "street.png");
    await expectHeldCalls(page, "backgrounds.uploadImages");
    await trackTag(page, "quiet-night.mp3").fill("钢琴");
    await leavePage(page);
    await returnTo(page, ROOM);
    await expectTracks(page, ["quiet-night.mp3", "钢琴"]);
    await releaseCalls(page, "backgrounds.uploadImages");
    await expect(toast(page, "上传背景")).toBeVisible();
    await expectImages(page, ROOM_IMAGE, ["street.png", ""]);
    await expectStored(page, ROOM, { bg_tags: "场景 1：室内、默认、夜晚\n场景 2：\n", bgm_tags: "音乐 1：钢琴\n" });
    await expectTracks(page, ["quiet-night.mp3", "钢琴"]);
  });

  test("keeps a tag typed during an upload to its own list while another group is open", async ({ page }) => {
    await openBackgrounds(page);
    await pickFiles(page, headerButton(page, "导入"), "seaside.bg");
    await expect(nameField(page)).toHaveValue("Imported Background 1");
    await openGroup(page, ROOM);
    await holdCalls(page, "backgrounds.uploadBgm");
    await pickMusic(page, "rain.ogg");
    await expectHeldCalls(page, "backgrounds.uploadBgm");
    await trackTag(page, "quiet-night.mp3").fill("雨夜");
    await openGroup(page, "Imported Background 1");
    await releaseCalls(page, "backgrounds.uploadBgm");
    await expect(toast(page, "上传音乐")).toBeVisible();
    await expect(tracks(page)).toHaveCount(0);
    await openGroup(page, ROOM);
    await expectTracks(page, ["quiet-night.mp3", "雨夜"], ["rain.ogg", ""]);
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：雨夜\n音乐 2：\n" });
  });

  test("says when an upload or a save fails, and works on the next try", async ({ page }) => {
    await openBackgrounds(page);
    await failNextCall(page, "backgrounds.uploadImages", "磁盘已满");
    await pickImages(page, "street.png");
    await expect(toast(page, "磁盘已满")).toContainText("上传背景");
    await expectImages(page, ROOM_IMAGE);
    await addImages(page, "street.png");
    await failNextCall(page, "backgrounds.save", "文件被占用");
    await trackTag(page, "quiet-night.mp3").fill("钢琴");
    await expect(toast(page, "文件被占用")).toContainText("保存失败");
    await expectTracks(page, ["quiet-night.mp3", "钢琴"]);
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：安静、夜晚\n" });
    await headerButton(page, "重试").click();
    await expect(page.getByRole("status").filter({ hasText: "已自动保存" })).toBeVisible();
    await expectStored(page, ROOM, { bgm_tags: "音乐 1：钢琴\n" });
  });

  test("exports and deletes several groups at once and leaves the rest alone", async ({ page }) => {
    await openBackgrounds(page);
    await pickFiles(page, headerButton(page, "导入"), "a.bg", "b.bg", "c.bg");
    await expect(nameField(page)).toHaveValue("Imported Background 3");
    await headerButton(page, "批量管理").click();
    const batch = dialog(page, "批量管理背景组");
    const tick = (name: string) => batch.getByRole("checkbox", { name: `选择「${name}」` });
    await batch.getByRole("searchbox").fill("Imported");
    await expect(tick(ROOM)).toHaveCount(0);
    await batch.getByRole("checkbox", { name: "全选" }).check();
    await batch.getByRole("searchbox").fill("");
    await expect(tick(ROOM)).not.toBeChecked();
    await tick("Imported Background 3").uncheck();
    await expect(batch.getByText("已选 2 / 4")).toBeVisible();
    await button(batch, "导出 (2)").click();
    await expect(toast(page, "已导出 2 项")).toBeVisible();
    const question = dialog(page, "批量删除 2 个背景组");
    await button(batch, "删除 (2)").click();
    await expect(question).toContainText("Imported Background 1, Imported Background 2");
    await button(question, "取消").click();
    expect(await storedNames(page)).toHaveLength(4);
    // One of the two cannot be deleted: it stays, is marked, and can be tried again.
    await failNextCall(page, "backgrounds.delete", "文件被占用");
    await button(batch, "删除 (2)").click();
    await button(question, "删除").click();
    await expect(toast(page, "删除失败")).toContainText("成功删除 1 项，失败 1 项。");
    await expect(batch.getByRole("row", { name: "Imported Background 1" })).toContainText("未完成");
    await expect(tick("Imported Background 2")).toHaveCount(0);
    await button(batch, "删除 (1)").click();
    await button(dialog(page, "批量删除 1 个背景组"), "删除").click();
    await expect(toast(page, "已删除 1 项")).toBeVisible();
    expect(await storedNames(page)).toEqual([ROOM, "Imported Background 3"]);
  });
});

test.describe("CUJ: background management on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  const list = (page: Page) => page.getByRole("list", { name: "背景组" });
  const cards = (page: Page) => list(page).getByRole("button");
  const card = (page: Page, name: string) => cards(page).filter({ hasText: name });
  const screenTitle = (page: Page) => page.getByRole("heading", { level: 1 });

  test.beforeEach(async ({ page }) => {
    await openControlledApp(page, "/settings/backgrounds");
    await expect(cards(page)).toHaveText([`${ROOM}1 张背景`], { timeout: 60_000 });
    await expect(nameField(page)).toBeHidden();
  });

  test("shows one group on a screen of its own, and back returns to the list", async ({ page }) => {
    await card(page, ROOM).click();
    await expect(screenTitle(page)).toHaveText(ROOM);
    await expect(nameField(page)).toHaveValue(ROOM);
    await expect(list(page)).toHaveCount(0);
    await addImages(page, "street.png");
    await trackTag(page, "quiet-night.mp3").fill("钢琴");
    await button(page, "背景").click();
    await expect(cards(page)).toHaveText([`${ROOM}2 张背景`]);
    await expect(nameField(page)).toBeHidden();
    await card(page, ROOM).click();
    await expectTracks(page, ["quiet-night.mp3", "钢琴"]);
    // The phone's own back button does the same.
    await page.goBack();
    await expect(card(page, ROOM)).toBeVisible();
    await expect(nameField(page)).toBeHidden();
  });

  test("adds a group with the round button, and deletes several from the list", async ({ page }) => {
    const startNew = async () => {
      await button(page, "添加背景").click();
      await button(dialog(page, "添加背景"), "新建背景组").click();
      await expect(screenTitle(page)).toHaveText("新建背景组");
      await expect(nameField(page)).toHaveValue("");
    };
    // Going back drops a group that was not created.
    await startNew();
    await nameField(page).fill("不要了");
    await button(page, "背景").click();
    await expect(cards(page)).toHaveCount(1);

    for (const name of ["海边小镇", "旧书店"]) {
      await startNew();
      await nameField(page).fill(name);
      await button(page, "创建").click();
      await expect(screenTitle(page)).toHaveText(name);
      await addImages(page, "a.png", "b.png");
      await button(page, "背景").click();
      await expect(card(page, name)).toContainText("2 张背景");
    }
    expect(await storedNames(page)).toEqual([ROOM, "海边小镇", "旧书店"]);

    await button(page, "批量管理").click();
    const batch = dialog(page, "批量管理背景组");
    await batch.getByRole("checkbox", { name: "选择「海边小镇」" }).click();
    await batch.getByRole("checkbox", { name: `选择「${ROOM}」` }).click();
    await button(batch, "删除 (2)").click();
    await button(dialog(page, "批量删除 2 个背景组"), "删除").click();
    await expect(batch.getByRole("checkbox")).toHaveCount(1);
    await batch.getByRole("button", { name: "关闭" }).first().click();
    await expect(cards(page)).toHaveText(["旧书店2 张背景"]);
  });

  test("deletes the open group from its menu, after asking", async ({ page }) => {
    await card(page, ROOM).click();
    const choose = async () => {
      await button(page, "更多操作").click();
      await button(dialog(page, ROOM), "删除背景组").click();
      await expect(dialog(page, "删除背景")).toContainText(`确认删除背景组「${ROOM}」？`);
    };
    await choose();
    await button(dialog(page, "删除背景"), "取消").click();
    await expect(screenTitle(page)).toHaveText(ROOM);
    expect(await storedNames(page)).toEqual([ROOM]);
    await choose();
    await button(dialog(page, "删除背景"), "删除").click();
    await expect(page.getByText("新建背景组后可在模板中引用。")).toBeVisible();
    await expect(button(page, "添加背景")).toBeVisible();
    expect(await storedNames(page)).toEqual([]);
  });
});
