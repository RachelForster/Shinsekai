import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectHeldCalls, failNextCall, goToRoute, holdCalls, openControlledApp, releaseCalls } from "./controlledApp";

interface StoredCharacter {
  character_setting: string;
  emotion_tags: string;
  name: string;
  sprites: { voice_text?: string }[];
  voice_references?: { text: string }[];
}

const NANAMI_SETTING = "温柔、带一点调皮的剧情向角色。";

test.setTimeout(90_000);
test.use({ actionTimeout: 15_000, viewport: { height: 800, width: 1280 } });

test.beforeEach(async ({ page }) => {
  await openControlledApp(page, "/settings/characters");
  await expect(currentCharacter(page)).toHaveText("Nanami", { timeout: 60_000 });
  await expect(setting(page)).toHaveValue(NANAMI_SETTING);
});

const currentCharacter = (page: Page) => page.getByRole("combobox", { name: "当前角色" });
const headerButton = (page: Page, name: string) =>
  page.locator(".character-page__header").getByRole("button", { name }).first();
const field = (page: Page, label: string) => page.getByRole("textbox", { name: label });
const setting = (page: Page) => field(page, "人物设定");
const speechSpeed = (page: Page) => page.getByRole("spinbutton", { name: "TTS 语速" });
const saveState = (page: Page) => page.locator(".character-page__header .autosave-status");
const toast = (page: Page, title: string) => page.locator(".toast").filter({ hasText: title }).last();

const basicSection = (page: Page) => page.locator("#character-basic");
const spritesSection = (page: Page) => page.locator("#character-sprites");
const spriteCards = (page: Page) => spritesSection(page).locator(".image-asset-card");
const spriteTags = (page: Page) => spritesSection(page).locator(".image-asset-card__meta");
const inspector = (page: Page) => spritesSection(page).locator(".asset-inspector");

/** The characters as they are stored, whatever the page shows. */
function storedCharacters(page: Page): Promise<StoredCharacter[]> {
  return page.evaluate(() => {
    const { __SHINSEKAI_IPC__: platform } = window as unknown as {
      __SHINSEKAI_IPC__: { characters: { list: () => Promise<StoredCharacter[]> } };
    };
    return platform.characters.list();
  });
}

async function expectStored(page: Page, name: string, field: "character_setting" | "emotion_tags", value: string) {
  await expect
    .poll(async () => (await storedCharacters(page)).find((character) => character.name === name)?.[field])
    .toBe(value);
}

async function openCharacter(page: Page, name: string) {
  await currentCharacter(page).click();
  await page.getByRole("option", { exact: true, name }).click();
  await expect(currentCharacter(page)).toHaveText(name);
  await expect(field(page, "角色名")).toHaveValue(name);
}

async function createCharacter(page: Page, name: string, text: string) {
  await headerButton(page, "新建").click();
  await field(page, "角色名").fill(name);
  await setting(page).fill(text);
  await headerButton(page, "创建").click();
  await expect(toast(page, "角色已保存")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText(name);
}

/** Goes to another page of the app and comes back. */
async function leaveAndReturn(page: Page) {
  await goToRoute(page, "/settings/system");
  await expect(page.locator(".character-page")).toHaveCount(0);
  await goToRoute(page, "/settings/characters");
  await expect(currentCharacter(page)).toBeVisible();
}

async function pickFiles(page: Page, button: Locator, names: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await button.click();
  await (
    await chooser
  ).setFiles(names.map((name) => ({ buffer: Buffer.from(name), mimeType: "application/octet-stream", name })));
}

async function uploadSprites(page: Page, names: string[]) {
  const before = await spriteCards(page).count();
  await pickFiles(page, spritesSection(page).getByRole("button", { exact: true, name: "上传立绘" }), names);
  await expect(spriteCards(page)).toHaveCount(before + names.length);
}

async function tagSprite(page: Page, number: number, tag: string) {
  await spriteCards(page)
    .nth(number - 1)
    .click();
  await inspector(page).getByLabel("立绘关键字标注").fill(tag);
  await expect(
    spriteCards(page)
      .nth(number - 1)
      .locator(".image-asset-card__meta"),
  ).toHaveText(tag);
}

test("a new character keeps every field after the page was left", async ({ page }) => {
  await headerButton(page, "新建").click();
  await field(page, "角色名").fill("Sora");
  await field(page, "名字颜色").fill("#3366cc");
  await field(page, "读音映射").fill("Sora=そら");
  await field(page, "人物简介").fill("天台上的画家");
  await setting(page).fill("话不多，喜欢画云。");
  await field(page, "GPT 模型路径").fill("E:/voices/sora.ckpt");
  await field(page, "SoVITS 模型").fill("E:/voices/sora.pth");
  await field(page, "参考音频文字内容").fill("今天的云很好看。");
  await field(page, "语言 (en/ja/zh)").fill("zh");
  await speechSpeed(page).fill("1.25");
  await headerButton(page, "创建").click();
  await expect(toast(page, "角色已保存")).toBeVisible();

  await openCharacter(page, "Nanami");
  await expect(setting(page)).toHaveValue(NANAMI_SETTING);
  await leaveAndReturn(page);
  await openCharacter(page, "Sora");
  // The folder name was suggested from the character's name.
  await expect(field(page, "上传数据目录名（英文）")).toHaveValue("sora");
  await expect(field(page, "名字颜色")).toHaveValue("#3366cc");
  await expect(field(page, "读音映射")).toHaveValue("Sora=そら");
  await expect(field(page, "人物简介")).toHaveValue("天台上的画家");
  await expect(setting(page)).toHaveValue("话不多，喜欢画云。");
  await expect(field(page, "GPT 模型路径")).toHaveValue("E:/voices/sora.ckpt");
  await expect(field(page, "SoVITS 模型")).toHaveValue("E:/voices/sora.pth");
  await expect(field(page, "参考音频文字内容")).toHaveValue("今天的云很好看。");
  await expect(field(page, "语言 (en/ja/zh)")).toHaveValue("zh");
  await expect(speechSpeed(page)).toHaveValue("1.25");
});

test("sprites are added, tagged and given a voice line", async ({ page }) => {
  await uploadSprites(page, ["smile.png", "angry.png"]);
  await tagSprite(page, 3, "表情：生气");
  await tagSprite(page, 2, "表情：微笑");
  await inspector(page).getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await inspector(page).getByLabel("语音文本").fill("早上好呀");
  await inspector(page).getByLabel("语音文本").press("Tab");
  await expect(toast(page, "保存文本")).toBeVisible();
  await pickFiles(page, inspector(page).getByRole("button", { name: "选择文件" }), ["morning.wav"]);
  await inspector(page).getByRole("button", { exact: true, name: "上传语音" }).click();
  await expect(spriteCards(page).nth(1)).toContainText("有语音");

  await leaveAndReturn(page);
  await expect(spriteTags(page)).toHaveText(["默认、微笑、惊讶", "表情：微笑", "表情：生气"]);
  await expect(spriteCards(page).nth(2)).toContainText("无语音");
  await spriteCards(page).nth(1).click();
  await expect(inspector(page).getByLabel("立绘关键字标注")).toHaveValue("表情：微笑");
  await expect(inspector(page).getByRole("radio", { name: "预设语音" })).toBeChecked();
  await expect(inspector(page).getByLabel("语音文本")).toHaveValue("早上好呀");
  await expect(inspector(page)).toContainText("morning.wav");
});

test("the voice line of a sprite is kept when the browser goes back right after typing", async ({ page }) => {
  await goToRoute(page, "/settings/system");
  await goToRoute(page, "/settings/characters");
  await inspector(page).getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await inspector(page).getByLabel("语音文本").fill("早上好呀");
  await page.goBack();
  await expect(page.locator(".character-page")).toHaveCount(0);
  await expect
    .poll(async () => (await storedCharacters(page)).find(({ name }) => name === "Nanami")?.sprites[0].voice_text)
    .toBe("早上好呀");
  await page.goForward();
  await expect(inspector(page).getByRole("radio", { name: "预设语音" })).toBeChecked();
  await expect(inspector(page).getByLabel("语音文本")).toHaveValue("早上好呀");
});

test("text of the character opened next is saved while a voice line of the former one still is", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await openCharacter(page, "Nanami");
  await spriteCards(page).first().click();
  await inspector(page).getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await failNextCall(page, "characters.saveSpriteVoiceText", "连接断开了");
  await inspector(page).getByLabel("语音文本").fill("早上好呀");
  await inspector(page).getByLabel("语音文本").blur();
  await expect(toast(page, "连接断开了")).toBeVisible();
  // The line is sent once more when its character is closed.
  await holdCalls(page, "characters.saveSpriteVoiceText");
  await openCharacter(page, "Sora");
  await expectHeldCalls(page, "characters.saveSpriteVoiceText");
  await setting(page).fill("喜欢画云，也喜欢画海。");
  await expectStored(page, "Sora", "character_setting", "喜欢画云，也喜欢画海。");
  await releaseCalls(page, "characters.saveSpriteVoiceText");
  await expect
    .poll(async () => (await storedCharacters(page)).find(({ name }) => name === "Nanami")?.sprites[0].voice_text)
    .toBe("早上好呀");
  await expect(setting(page)).toHaveValue("喜欢画云，也喜欢画海。");
});

test("a space typed in one reference voice stays when the save of another one ends", async ({ page }) => {
  const voices = page.locator("#character-voice-references");
  const line = (row: number) => voices.getByLabel("台词").nth(row);
  await pickFiles(page, voices.getByRole("button", { exact: true, name: "上传语音" }), ["happy.wav", "sad.wav"]);
  await expect(line(1)).toBeVisible();
  await line(1).fill("今天");
  await line(1).blur();
  await expect(toast(page, "参考语音标注已保存")).toBeVisible();
  await expect(line(0)).toBeEnabled();
  await holdCalls(page, "characters.updateVoiceReferences");
  await line(0).fill("早上好呀");
  await leaveAndReturn(page);
  await expectHeldCalls(page, "characters.updateVoiceReferences");
  await expect(line(0)).toHaveValue("早上好呀");
  await line(1).press("End");
  await page.keyboard.type(" ");
  await releaseCalls(page, "characters.updateVoiceReferences");
  // Without a number: the page has heard that the first line is saved.
  await expect(voices.getByRole("button", { exact: true, name: "保存标注" })).toBeVisible();
  await page.keyboard.type("也要加油");
  await expect(line(1)).toHaveValue("今天 也要加油");
  await line(1).blur();
  await expect
    .poll(async () => (await storedCharacters(page))[0].voice_references?.map(({ text }) => text))
    .toEqual(["早上好呀", "今天 也要加油"]);
});

test("removing sprites asks first, and removing one leaves the whole tags of the others", async ({ page }) => {
  const question = page.getByRole("dialog");
  await uploadSprites(page, ["smile.png", "wave.png"]);
  await tagSprite(page, 2, "表情：微笑");
  await tagSprite(page, 3, "动作: 挥手：左手");
  const savedTags = "立绘 1：默认、微笑、惊讶\n立绘 2：表情：微笑\n立绘 3：动作: 挥手：左手\n";
  await expectStored(page, "Nanami", "emotion_tags", savedTags);
  await spriteCards(page).nth(0).click();
  await inspector(page).getByRole("button", { name: "移除" }).click();
  await expect(question).toContainText("确认从「Nanami」删除立绘 #1「present_example.png」？");
  await question.getByRole("button", { exact: true, name: "取消" }).click();
  await expect(question).toBeHidden();
  await expect(spriteCards(page)).toHaveCount(3);

  await inspector(page).getByRole("button", { name: "移除" }).click();
  await question.getByRole("button", { exact: true, name: "移除" }).click();
  await expect(spriteCards(page)).toHaveCount(2);
  await expect(spriteTags(page)).toHaveText(["表情：微笑", "动作: 挥手：左手"]);
  await expectStored(page, "Nanami", "emotion_tags", "立绘 1：表情：微笑\n立绘 2：动作: 挥手：左手\n");
  await leaveAndReturn(page);
  await expect(spriteTags(page)).toHaveText(["表情：微笑", "动作: 挥手：左手"]);

  await spritesSection(page).getByRole("button", { name: "删除所有" }).click();
  await expect(question).toContainText("确认从「Nanami」删除全部 2 张立绘？");
  await question.getByRole("button", { exact: true, name: "取消" }).click();
  await expect(question).toBeHidden();
  await expect(spriteCards(page)).toHaveCount(2);
  await spritesSection(page).getByRole("button", { name: "删除所有" }).click();
  await question.getByRole("button", { exact: true, name: "删除" }).click();
  await expect(spritesSection(page)).toContainText("暂无立绘");
  await expectStored(page, "Nanami", "emotion_tags", "");
});

test("the lock keeps a character from being deleted, and a delete asks first", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  const remove = basicSection(page).getByRole("button", { exact: true, name: "删除" });
  await expect(remove).toBeEnabled();
  await basicSection(page).getByRole("button", { name: "加锁，防止误删" }).click();
  await expect(remove).toBeDisabled();
  await leaveAndReturn(page);
  await expect(currentCharacter(page)).toHaveText("Sora");
  const unlock = basicSection(page).getByRole("button", { name: "已加锁，点击解锁" });
  await expect(unlock).toHaveAttribute("aria-pressed", "true");
  await expect(remove).toBeDisabled();

  await unlock.click();
  await remove.click();
  const question = page.getByRole("dialog", { name: "删除角色" });
  await expect(question).toContainText("确认删除角色「Sora」？");
  await question.getByRole("button", { exact: true, name: "取消" }).click();
  await expect(question).toBeHidden();
  await expect(currentCharacter(page)).toHaveText("Sora");
  await expect(setting(page)).toHaveValue("话不多，喜欢画云。");

  await remove.click();
  await question.getByRole("button", { exact: true, name: "删除" }).click();
  await expect(toast(page, "角色已删除")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText("Nanami");
  await currentCharacter(page).click();
  await expect(page.getByRole("option")).toHaveText(["Nanami"]);
});

test("a character goes on working after its delete has failed", async ({ page }) => {
  await failNextCall(page, "characters.delete", "文件正在使用");
  await basicSection(page).getByRole("button", { exact: true, name: "删除" }).click();
  await page.getByRole("dialog", { name: "删除角色" }).getByRole("button", { exact: true, name: "删除" }).click();
  await expect(toast(page, "文件正在使用")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText("Nanami");
  await page.getByRole("dialog", { name: "删除角色" }).getByRole("button", { exact: true, name: "取消" }).click();
  await setting(page).fill("删除失败以后写的。");
  await expectStored(page, "Nanami", "character_setting", "删除失败以后写的。");
});

test("a character deleted while its text is being saved does not come back", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await holdCalls(page, "characters.save");
  await setting(page).fill("删除之前写的。");
  await expectHeldCalls(page, "characters.save");
  await basicSection(page).getByRole("button", { exact: true, name: "删除" }).click();
  await page.getByRole("dialog", { name: "删除角色" }).getByRole("button", { exact: true, name: "删除" }).click();
  await releaseCalls(page, "characters.save");
  await expect(toast(page, "角色已删除")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText("Nanami");
  await leaveAndReturn(page);
  await currentCharacter(page).click();
  await expect(page.getByRole("option")).toHaveText(["Nanami"]);
});

test("a character package is exported and imported", async ({ page }) => {
  await headerButton(page, "导出").click();
  await expect(toast(page, "导出完成")).toContainText("Nanami.char");

  await pickFiles(page, headerButton(page, "导入"), ["Sora.char"]);
  await expect(toast(page, "导入 1 个角色")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText("Imported 1");
  await expect(setting(page)).toHaveValue("导入预览角色");
  await openCharacter(page, "Nanami");
  await expect(setting(page)).toHaveValue(NANAMI_SETTING);
});

test("an import that ends late leaves the character that was opened meanwhile", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await holdCalls(page, "characters.import");
  await pickFiles(page, headerButton(page, "导入"), ["Mio.char"]);
  await expectHeldCalls(page, "characters.import");
  await openCharacter(page, "Nanami");
  await setting(page).fill("导入的时候写的。");
  await releaseCalls(page, "characters.import");
  await expect(toast(page, "导入 1 个角色")).toBeVisible();
  await expect(currentCharacter(page)).toHaveText("Nanami");
  await expect(setting(page)).toHaveValue("导入的时候写的。");
  await expectStored(page, "Nanami", "character_setting", "导入的时候写的。");
  await openCharacter(page, "Imported 1");
  await expect(setting(page)).toHaveValue("导入预览角色");
});

test("text typed while a save runs stays and is saved after it", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await holdCalls(page, "characters.save");
  await setting(page).fill("第一句。");
  await expectHeldCalls(page, "characters.save");
  await setting(page).fill("第一句。第二句。");
  await expect(saveState(page)).toHaveText("保存中…");
  await releaseCalls(page, "characters.save");
  await expectStored(page, "Sora", "character_setting", "第一句。第二句。");
  await expect(saveState(page)).toHaveText("已自动保存");
  await expect(setting(page)).toHaveValue("第一句。第二句。");
});

test("text typed while a new character is being created stays and is saved", async ({ page }) => {
  await headerButton(page, "新建").click();
  await field(page, "角色名").fill("Sora");
  await setting(page).fill("第一句。");
  await holdCalls(page, "characters.save");
  await headerButton(page, "创建").click();
  await expectHeldCalls(page, "characters.save");
  await setting(page).fill("第一句。第二句。");
  await releaseCalls(page, "characters.save");
  await expect(currentCharacter(page)).toHaveText("Sora");
  await expect(setting(page)).toHaveValue("第一句。第二句。");
  await expectStored(page, "Sora", "character_setting", "第一句。第二句。");
});

test("text of a character that is still being saved is there when it is opened again", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await openCharacter(page, "Nanami");
  await holdCalls(page, "characters.save");
  await setting(page).fill("正在保存的。");
  await expectHeldCalls(page, "characters.save");
  await setting(page).fill("正在保存的。还没保存的。");
  await openCharacter(page, "Sora");
  await expect(setting(page)).toHaveValue("话不多，喜欢画云。");
  await openCharacter(page, "Nanami");
  await expect(setting(page)).toHaveValue("正在保存的。还没保存的。");
  await openCharacter(page, "Sora");

  await releaseCalls(page, "characters.save");
  await expectStored(page, "Nanami", "character_setting", "正在保存的。还没保存的。");
  await expect(setting(page)).toHaveValue("话不多，喜欢画云。");
  await expectStored(page, "Sora", "character_setting", "话不多，喜欢画云。");
  await openCharacter(page, "Nanami");
  await expect(setting(page)).toHaveValue("正在保存的。还没保存的。");
});

test("text typed right before the page is left is saved", async ({ page }) => {
  await holdCalls(page, "characters.save");
  await setting(page).fill("离开之前写的。");
  await leaveAndReturn(page);
  await expect(setting(page)).toHaveValue("离开之前写的。");
  await releaseCalls(page, "characters.save");
  await expectStored(page, "Nanami", "character_setting", "离开之前写的。");
  await expect(setting(page)).toHaveValue("离开之前写的。");
});

test("a save that fails keeps the text and can be tried again", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await failNextCall(page, "characters.save", "磁盘空间不足");
  await setting(page).fill("保存失败也不能丢。");
  await expect(toast(page, "保存失败")).toContainText("磁盘空间不足");
  await expect(saveState(page)).toContainText("自动保存失败");
  await expect(setting(page)).toHaveValue("保存失败也不能丢。");
  await expectStored(page, "Sora", "character_setting", "话不多，喜欢画云。");

  await saveState(page).getByRole("button", { name: "重试" }).click();
  await expect(saveState(page)).toHaveText("已自动保存");
  await expect(setting(page)).toHaveValue("保存失败也不能丢。");
  await expectStored(page, "Sora", "character_setting", "保存失败也不能丢。");
});

test("a rename keeps the text typed while the new name is being saved", async ({ page }) => {
  await holdCalls(page, "characters.save");
  await field(page, "角色名").fill("Nana");
  await expect(saveState(page)).toHaveText("名称/目录待确认");
  await field(page, "角色名").press("Enter");
  await expectHeldCalls(page, "characters.save");
  await setting(page).fill("改名的时候写的。");
  await releaseCalls(page, "characters.save");
  await expect(currentCharacter(page)).toHaveText("Nana");
  await expect(setting(page)).toHaveValue("改名的时候写的。");
  await expectStored(page, "Nana", "character_setting", "改名的时候写的。");
  await currentCharacter(page).click();
  await expect(page.getByRole("option")).toHaveText(["Nana"]);
});

test("text whose save has failed is still there after another character was opened", async ({ page }) => {
  await createCharacter(page, "Sora", "话不多，喜欢画云。");
  await failNextCall(page, "characters.save", "磁盘空间不足");
  await setting(page).fill("保存失败也不能丢。");
  await expect(saveState(page)).toContainText("自动保存失败");
  await openCharacter(page, "Nanami");
  await expect(setting(page)).toHaveValue(NANAMI_SETTING);
  await openCharacter(page, "Sora");
  await expect(setting(page)).toHaveValue("保存失败也不能丢。");
  await expectStored(page, "Sora", "character_setting", "保存失败也不能丢。");
});

test("text typed while sprites are uploaded stays and is saved", async ({ page }) => {
  await holdCalls(page, "characters.uploadSprites");
  await pickFiles(page, spritesSection(page).getByRole("button", { exact: true, name: "上传立绘" }), ["smile.png"]);
  await expectHeldCalls(page, "characters.uploadSprites");
  await setting(page).fill("上传的时候写的。");
  await releaseCalls(page, "characters.uploadSprites");
  await expect(spriteCards(page)).toHaveCount(2);
  await expect(setting(page)).toHaveValue("上传的时候写的。");
  await expectStored(page, "Nanami", "character_setting", "上传的时候写的。");
});
