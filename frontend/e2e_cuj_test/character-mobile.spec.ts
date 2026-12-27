import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectHeldCalls, failNextCall, holdCalls, openControlledApp, releaseCalls } from "./controlledApp";

interface StoredCharacter {
  character_setting: string;
  emotion_tags: string;
  name: string;
  sprites: { voice_text?: string; voice_type?: string }[];
  voice_references?: { emotion: string; text: string }[];
}

const NANAMI_SETTING = "温柔、带一点调皮的剧情向角色。";
const SORA_SETTING = "话不多，喜欢画云。";

test.setTimeout(90_000);
test.use({ actionTimeout: 15_000, viewport: { height: 844, width: 390 } });

test.beforeEach(async ({ page }) => {
  await openControlledApp(page, "/settings/more");
  await expect(bottomTabs(page)).toBeVisible({ timeout: 60_000 });
  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await expect(card(page, "Nanami")).toBeVisible();
});

const bottomTabs = (page: Page) => page.locator(".mobile-bottom-nav");
const topBar = (page: Page) => page.locator(".m3-top-app-bar");
const saveState = (page: Page) => topBar(page).getByRole("status");
const characterList = (page: Page) => page.getByRole("list", { exact: true, name: "角色" });
const card = (page: Page, name: string) => characterList(page).getByRole("button", { name });
const tab = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "角色资料分区" }).getByRole("tab", { exact: true, name });
const field = (page: Page, label: string) => page.getByRole("textbox", { name: label });
const setting = (page: Page) => field(page, "人物设定");
const toast = (page: Page, title: string) => page.locator(".toast").filter({ hasText: title }).last();

async function storedCharacter(page: Page, name: string): Promise<StoredCharacter | undefined> {
  const characters = await page.evaluate(() => {
    const { __SHINSEKAI_IPC__: platform } = window as unknown as {
      __SHINSEKAI_IPC__: { characters: { list: () => Promise<StoredCharacter[]> } };
    };
    return platform.characters.list();
  });
  return characters.find((character) => character.name === name);
}

async function expectStoredSetting(page: Page, name: string, text: string) {
  await expect.poll(async () => (await storedCharacter(page, name))?.character_setting).toBe(text);
}

async function expectStoredLine(page: Page, name: string, sprite: number, text: string) {
  await expect.poll(async () => (await storedCharacter(page, name))?.sprites[sprite - 1]?.voice_text).toBe(text);
}

async function expectStoredTags(page: Page, name: string, tags: string) {
  await expect.poll(async () => (await storedCharacter(page, name))?.emotion_tags).toBe(tags);
}

/** Opens a character from the list; its screen carries its name in the title bar. */
async function openCharacter(page: Page, name: string, tabName: string) {
  await card(page, name).click();
  await expect(topBar(page).getByRole("heading", { exact: true, name })).toBeVisible();
  await tab(page, tabName).click();
  await expect(tab(page, tabName)).toHaveAttribute("aria-selected", "true");
}

async function goBackToList(page: Page) {
  await page.goBack();
  await expect(characterList(page)).toBeVisible();
}

async function pickFiles(page: Page, button: Locator, names: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await button.click();
  await (
    await chooser
  ).setFiles(names.map((name) => ({ buffer: Buffer.from(name), mimeType: "application/octet-stream", name })));
}

/** Opens one of the rows behind the list's add button. */
async function addSheetAction(page: Page, name: string) {
  await page.getByRole("button", { exact: true, name: "添加角色" }).click();
  return page.getByRole("dialog", { name: "添加角色" }).getByRole("button", { name });
}

/** Adds "Sora" next to the sample character, and ends on the list. */
async function createSora(page: Page) {
  await (await addSheetAction(page, "新建角色")).click();
  await field(page, "角色名").fill("Sora");
  await tab(page, "设定").click();
  await setting(page).fill(SORA_SETTING);
  await page.getByRole("button", { exact: true, name: "创建" }).click();
  await expect(topBar(page).getByRole("heading", { exact: true, name: "Sora" })).toBeVisible();
  await goBackToList(page);
}

async function expectSettingsHub(page: Page) {
  await expect(page).toHaveURL(/#\/settings\/more$/);
  await expect(bottomTabs(page).getByRole("link", { name: "设置" })).toHaveAttribute("aria-current", "page");
}

test("a character opens as its own screen, and back leads out one screen at a time", async ({ page }) => {
  await expect(card(page, "Nanami")).toContainText("1 张立绘 · 1 套服装");
  await card(page, "Nanami").click();
  await expect(topBar(page).getByRole("heading", { exact: true, name: "Nanami" })).toBeVisible();
  await expect(characterList(page)).toHaveCount(0);
  await expect(bottomTabs(page)).toBeHidden();
  await expect(page.getByRole("tab")).toHaveText(["资料", "设定", "立绘", "语音", "关系"]);
  await expect(field(page, "角色名")).toHaveValue("Nanami");
  await expect(setting(page)).toBeHidden();
  await tab(page, "设定").click();
  await expect(setting(page)).toHaveValue(NANAMI_SETTING);
  await expect(field(page, "角色名")).toBeHidden();
  await tab(page, "语音").click();
  await expect(field(page, "参考音频文字内容")).toHaveValue("欢迎来到新世界。");

  // Not back through the tabs: the next screen is the list, and then what was open before it.
  await goBackToList(page);
  await expect(bottomTabs(page)).toBeVisible();
  await page.goBack();
  await expectSettingsHub(page);

  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await openCharacter(page, "Nanami", "设定");
  await topBar(page).getByRole("button", { exact: true, name: "角色" }).click();
  await expect(characterList(page)).toBeVisible();
  await page.goBack();
  await expectSettingsHub(page);
});

test("a new character takes the place of its form, so back leads to the list", async ({ page }) => {
  await (await addSheetAction(page, "新建角色")).click();
  await expect(topBar(page).getByRole("heading", { name: "新建角色" })).toBeVisible();
  await expect(saveState(page)).toHaveText("还没创建");
  await field(page, "角色名").fill("Rin");
  await goBackToList(page);
  await expect(characterList(page).getByRole("listitem")).toHaveCount(1);

  await (await addSheetAction(page, "新建角色")).click();
  await expect(field(page, "角色名")).toHaveValue("");
  await field(page, "角色名").fill("Sora");
  await field(page, "读音映射").fill("Sora=そら");
  await tab(page, "设定").click();
  await setting(page).fill(SORA_SETTING);
  await page.getByRole("button", { exact: true, name: "创建" }).click();
  await expect(topBar(page).getByRole("heading", { exact: true, name: "Sora" })).toBeVisible();
  await expect(tab(page, "设定")).toHaveAttribute("aria-selected", "true");
  await goBackToList(page);
  await expect(characterList(page).getByRole("listitem")).toHaveText([/Nanami/, /Sora.*还没有立绘/]);

  await openCharacter(page, "Sora", "资料");
  await expect(field(page, "读音映射")).toHaveValue("Sora=そら");
  await tab(page, "设定").click();
  await expect(setting(page)).toHaveValue(SORA_SETTING);
  await goBackToList(page);
  await page.goBack();
  await expectSettingsHub(page);
});

test("text typed right before another character is opened stays with its own character", async ({ page }) => {
  await createSora(page);
  await openCharacter(page, "Nanami", "设定");
  await holdCalls(page, "characters.save");
  await setting(page).fill("换角色之前写的。");
  await goBackToList(page);
  await openCharacter(page, "Sora", "设定");
  await expect(setting(page)).toHaveValue(SORA_SETTING);
  await goBackToList(page);
  await openCharacter(page, "Nanami", "设定");
  await expect(setting(page)).toHaveValue("换角色之前写的。");

  await expectHeldCalls(page, "characters.save");
  await releaseCalls(page, "characters.save");
  await expectStoredSetting(page, "Nanami", "换角色之前写的。");
  await expect(setting(page)).toHaveValue("换角色之前写的。");
  await expectStoredSetting(page, "Sora", SORA_SETTING);
});

test("text typed right before the browser goes back out of the characters is saved", async ({ page }) => {
  await openCharacter(page, "Nanami", "设定");
  await holdCalls(page, "characters.save");
  await setting(page).fill("退出之前写的。");
  await goBackToList(page);
  await page.goBack();
  await expectSettingsHub(page);
  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await openCharacter(page, "Nanami", "设定");
  await expect(setting(page)).toHaveValue("退出之前写的。");
  await releaseCalls(page, "characters.save");
  await expectStoredSetting(page, "Nanami", "退出之前写的。");
  await expect(setting(page)).toHaveValue("退出之前写的。");
});

test("the line of a reference voice is kept when the browser goes back right after typing", async ({ page }) => {
  const voices = page.locator("#character-voice-references");
  await openCharacter(page, "Nanami", "语音");
  await pickFiles(page, voices.getByRole("button", { exact: true, name: "上传语音" }), ["happy.wav"]);
  await expect(voices).toContainText("happy.wav");
  await voices.getByLabel("情绪").fill("开心");
  await voices.getByLabel("台词").fill("今天也要加油哦！");
  await goBackToList(page);
  await openCharacter(page, "Nanami", "语音");
  await expect(voices.getByLabel("台词")).toHaveValue("今天也要加油哦！");
  await expect(voices.getByLabel("情绪")).toHaveValue("开心");
  expect((await storedCharacter(page, "Nanami"))?.voice_references).toMatchObject([
    { emotion: "开心", text: "今天也要加油哦！" },
  ]);
});

test("the line of a reference voice is still there when saving it fails after the page was left", async ({ page }) => {
  const voices = page.locator("#character-voice-references");
  await openCharacter(page, "Nanami", "语音");
  await pickFiles(page, voices.getByRole("button", { exact: true, name: "上传语音" }), ["happy.wav"]);
  await expect(voices).toContainText("happy.wav");
  await failNextCall(page, "characters.updateVoiceReferences", "连接断开了");
  await voices.getByLabel("台词").fill("今天也要加油哦！");
  await goBackToList(page);
  await expect(toast(page, "连接断开了")).toBeVisible();
  await openCharacter(page, "Nanami", "语音");
  await expect(voices.getByLabel("台词")).toHaveValue("今天也要加油哦！");

  await goBackToList(page);
  await expect
    .poll(async () => (await storedCharacter(page, "Nanami"))?.voice_references?.[0].text)
    .toBe("今天也要加油哦！");
});

test("the line of a reference voice is there again while it is still being saved", async ({ page }) => {
  const voices = page.locator("#character-voice-references");
  await openCharacter(page, "Nanami", "语音");
  await pickFiles(page, voices.getByRole("button", { exact: true, name: "上传语音" }), ["happy.wav"]);
  await expect(voices).toContainText("happy.wav");
  await holdCalls(page, "characters.updateVoiceReferences");
  await voices.getByLabel("台词").fill("今天也要加油哦！");
  await goBackToList(page);
  await page.goBack();
  await expectSettingsHub(page);
  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await openCharacter(page, "Nanami", "语音");
  await expect(voices.getByLabel("台词")).toHaveValue("今天也要加油哦！");
  await expectHeldCalls(page, "characters.updateVoiceReferences");
  await releaseCalls(page, "characters.updateVoiceReferences");
  await expect
    .poll(async () => (await storedCharacter(page, "Nanami"))?.voice_references?.[0].text)
    .toBe("今天也要加油哦！");
  await expect(voices.getByLabel("台词")).toHaveValue("今天也要加油哦！");
});

test("the voice line of a sprite is kept when the browser goes back right after typing", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "立绘" });
  await openCharacter(page, "Nanami", "立绘");
  await page.getByRole("button", { name: "立绘 1" }).click();
  await editor.getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await expect(editor.getByLabel("语音文本")).toHaveValue("欢迎来到新世界。");
  await editor.getByLabel("语音文本").fill("早上好呀");
  await goBackToList(page);
  await page.goBack();
  await expectSettingsHub(page);
  await expectStoredLine(page, "Nanami", 1, "早上好呀");
  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await openCharacter(page, "Nanami", "立绘");
  await page.getByRole("button", { name: "立绘 1" }).click();
  await expect(editor.getByRole("radio", { name: "预设语音" })).toBeChecked();
  await expect(editor.getByLabel("语音文本")).toHaveValue("早上好呀");
});

test("the voice line of a sprite is still there when saving it fails after the page was left", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "立绘" });
  await openCharacter(page, "Nanami", "立绘");
  await page.getByRole("button", { name: "立绘 1" }).click();
  await editor.getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await failNextCall(page, "characters.saveSpriteVoiceText", "连接断开了");
  await editor.getByLabel("语音文本").fill("早上好呀");
  await goBackToList(page);
  await page.goBack();
  await expectSettingsHub(page);
  await expect(toast(page, "连接断开了")).toBeVisible();
  await expectStoredLine(page, "Nanami", 1, "欢迎来到新世界。");
  await bottomTabs(page).getByRole("link", { name: "角色" }).click();
  await openCharacter(page, "Nanami", "立绘");
  await page.getByRole("button", { name: "立绘 1" }).click();
  await expect(editor.getByLabel("语音文本")).toHaveValue("早上好呀");
  await editor.getByRole("button", { exact: true, name: "关闭" }).click();
  await goBackToList(page);
  await expectStoredLine(page, "Nanami", 1, "早上好呀");
});

test("a sprite is tagged and given a voice line, and removing another keeps its whole tag", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "立绘" });
  const captions = page.locator(".character-sprites-mobile__caption");
  await openCharacter(page, "Nanami", "立绘");
  await pickFiles(page, page.getByRole("button", { exact: true, name: "上传立绘" }), ["wave.png"]);
  await page.getByRole("button", { name: "立绘 2" }).click();
  await editor.getByLabel("立绘关键字标注").fill("动作: 挥手：左手");
  await editor.getByRole("radiogroup", { name: "语音类型" }).getByText("预设语音").click();
  await editor.getByLabel("语音文本").fill("早上好呀");
  await editor.getByRole("button", { exact: true, name: "关闭" }).click();
  await expect(captions).toHaveText(["1 · 默认、微笑、惊讶", "2 · 动作: 挥手：左手"]);
  await expectStoredTags(page, "Nanami", "立绘 1：默认、微笑、惊讶\n立绘 2：动作: 挥手：左手\n");
  await expectStoredLine(page, "Nanami", 2, "早上好呀");

  await page.getByRole("button", { name: "立绘 1" }).click();
  await editor.getByRole("button", { name: "移除" }).click();
  const question = page.getByRole("dialog", { exact: true, name: "移除" });
  await expect(question).toContainText("确认从「Nanami」删除立绘 #1「present_example.png」？");
  await question.getByRole("button", { exact: true, name: "移除" }).click();
  await expect(captions).toHaveText(["1 · 动作: 挥手：左手"]);
  await expectStoredTags(page, "Nanami", "立绘 1：动作: 挥手：左手\n");
  await expectStoredLine(page, "Nanami", 1, "早上好呀");
  await goBackToList(page);
  await openCharacter(page, "Nanami", "立绘");
  await expect(captions).toHaveText(["1 · 动作: 挥手：左手"]);
  await page.getByRole("button", { name: "立绘 1" }).click();
  await expect(editor.getByLabel("语音文本")).toHaveValue("早上好呀");
});

test("a locked character cannot be deleted, and a deleted one leaves the list", async ({ page }) => {
  const more = page.getByRole("dialog", { name: "更多操作" });
  const remove = more.getByRole("button", { name: "删除角色" });
  const question = page.getByRole("dialog", { name: "删除角色" });
  await createSora(page);
  await openCharacter(page, "Sora", "设定");
  await topBar(page).getByRole("button", { name: "加锁，防止误删" }).click();
  await expect(topBar(page).getByRole("button", { name: "已加锁，点击解锁" })).toBeVisible();
  await topBar(page).getByRole("button", { name: "更多操作" }).click();
  await expect(remove).toBeDisabled();
  await expect(remove).toContainText("已加锁，先点右上角的锁解开");
  await more.press("Escape");
  await goBackToList(page);
  await expect(card(page, "Sora").getByRole("img", { name: "已加锁" })).toBeVisible();
  await expect(card(page, "Nanami").getByRole("img", { name: "已加锁" })).toHaveCount(0);

  await openCharacter(page, "Sora", "设定");
  await topBar(page).getByRole("button", { name: "已加锁，点击解锁" }).click();
  await topBar(page).getByRole("button", { name: "更多操作" }).click();
  await remove.click();
  await expect(question).toContainText("确认删除角色「Sora」？");
  await question.getByRole("button", { exact: true, name: "取消" }).click();
  await expect(question).toBeHidden();
  await expect(setting(page)).toHaveValue(SORA_SETTING);
  await topBar(page).getByRole("button", { name: "更多操作" }).click();
  await remove.click();
  await question.getByRole("button", { exact: true, name: "删除" }).click();
  await expect(characterList(page).getByRole("listitem")).toHaveText([/Nanami/]);
  expect(await storedCharacter(page, "Sora")).toBeUndefined();
});

test("a save that fails says so, keeps the text and can be tried again", async ({ page }) => {
  await createSora(page);
  await openCharacter(page, "Sora", "设定");
  await failNextCall(page, "characters.save", "磁盘空间不足");
  await setting(page).fill("保存失败也不能丢。");
  const problem = page.getByRole("alert").filter({ hasText: "磁盘空间不足" });
  await expect(problem).toBeVisible();
  await expect(saveState(page)).toHaveText("自动保存失败");
  await expect(setting(page)).toHaveValue("保存失败也不能丢。");
  await expectStoredSetting(page, "Sora", SORA_SETTING);
  await problem.getByRole("button", { name: "重试" }).click();
  await expect(saveState(page)).toHaveText("已自动保存");
  await expect(problem).toBeHidden();
  await expectStoredSetting(page, "Sora", "保存失败也不能丢。");
});

test("an import that ends late leaves the open character on screen", async ({ page }) => {
  await holdCalls(page, "characters.import");
  await pickFiles(page, await addSheetAction(page, "导入角色包"), ["Mio.char"]);
  await expectHeldCalls(page, "characters.import");
  await openCharacter(page, "Nanami", "设定");
  await setting(page).fill("导入的时候写的。");
  await releaseCalls(page, "characters.import");
  await expect(toast(page, "导入 1 个角色")).toBeVisible();
  await expect(topBar(page).getByRole("heading", { exact: true, name: "Nanami" })).toBeVisible();
  await expect(setting(page)).toHaveValue("导入的时候写的。");
  await expectStoredSetting(page, "Nanami", "导入的时候写的。");
  await goBackToList(page);
  await openCharacter(page, "Imported 1", "设定");
  await expect(setting(page)).toHaveValue("导入预览角色");
});

test("an imported character card opens with its guide", async ({ page }) => {
  const guide = page.getByText("已导入角色卡「Imported 1」");
  await pickFiles(page, await addSheetAction(page, "导入角色包"), ["Mio.json"]);
  await expect(topBar(page).getByRole("heading", { exact: true, name: "Imported 1" })).toBeVisible();
  await expect(guide).toBeVisible();
  await page.getByRole("button", { name: "暂不处理" }).click();
  await expect(guide).toBeHidden();
  await goBackToList(page);
  await expect(characterList(page).getByRole("listitem")).toHaveText([/Nanami/, /Imported 1/]);
});

test("search narrows the list", async ({ page }) => {
  const names = characterList(page).getByRole("listitem");
  await createSora(page);
  await topBar(page).getByRole("button", { name: "搜索角色" }).click();
  await page.getByRole("searchbox", { name: "搜索角色" }).fill("SO");
  await expect(names).toHaveText([/Sora/]);
  await page.getByRole("searchbox", { name: "搜索角色" }).fill("Mio");
  await expect(page.getByText("没有找到“Mio”")).toBeVisible();
  await expect(characterList(page)).toHaveCount(0);
  await topBar(page).getByRole("button", { name: "搜索角色" }).click();
  await expect(names).toHaveText([/Nanami/, /Sora/]);
});

test("unsaved relation rows ask before the character is left", async ({ page }) => {
  const back = topBar(page).getByRole("button", { exact: true, name: "角色" });
  const relations = page.locator("#character-relations");
  const question = page.getByRole("dialog", { name: "不保存就离开？" });
  await createSora(page);
  await openCharacter(page, "Nanami", "关系");
  await relations.getByRole("textbox", { exact: true, name: "目标 1" }).fill("Sora");
  await relations.getByRole("textbox", { exact: true, name: "关系 1" }).fill("一起画画的朋友");
  await expect(saveState(page)).toHaveText("关系未保存");
  await back.click();
  await question.getByRole("button", { name: "继续编辑" }).click();
  await expect(question).toBeHidden();
  await expect(relations.getByRole("textbox", { exact: true, name: "关系 1" })).toHaveValue("一起画画的朋友");

  await relations.getByRole("button", { exact: true, name: "保存" }).click();
  await expect(saveState(page)).not.toHaveText("关系未保存");
  await back.click();
  await expect(characterList(page)).toBeVisible();
  await openCharacter(page, "Nanami", "关系");
  await expect(relations.getByRole("textbox", { exact: true, name: "关系 1" })).toHaveValue("一起画画的朋友");
  await relations.getByRole("textbox", { exact: true, name: "关系 1" }).fill("不想保存的");
  await back.click();
  await question.getByRole("button", { exact: true, name: "离开" }).click();
  await expect(characterList(page)).toBeVisible();
  await openCharacter(page, "Nanami", "关系");
  await expect(relations.getByRole("textbox", { exact: true, name: "关系 1" })).toHaveValue("一起画画的朋友");
});
