import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import {
  callCount,
  expectHeldCalls,
  failNextCall,
  goToRoute,
  holdCalls,
  openControlledApp,
  releaseCalls,
} from "./controlledApp";
import { button, chooseFromMore, giveSessionId } from "./phoneStage";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);
test.use({ viewport: { height: 844, width: 390 } });

/** The preview has one character. A second one tells "the chosen one" from "the first one". */
async function addSecondCharacter(page: Page) {
  await page.evaluate(async () => {
    const { characters } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    const [nanami] = await characters.list();
    await characters.save({ ...nanami, id: undefined, name: "Mio", sprite_prefix: "mio" });
  });
}

/** Two chats that were used and ended, the one with Mio last. */
async function addPastChats(page: Page) {
  await page.evaluate(async () => {
    const { chat } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    const past = [
      ["Nanami", "晚间散步"],
      ["Mio", "清晨咖啡"],
    ];
    for (const [name, conversationTitle] of past) {
      const historyPath = `cuj-${name}`;
      await chat.launch({ backgroundName: "", characters: [name], conversationTitle, historyPath, templateId: "" });
      await chat.close();
    }
  });
}

/** Opens the Chats tab of the phone with the data already in place. */
async function openChatsTab(page: Page, { pastChats = false } = {}) {
  await openControlledApp(page, "/settings/more");
  await addSecondCharacter(page);
  if (pastChats) await addPastChats(page);
  await goToRoute(page, "/settings/templates");
  await expect(button(page, "新建聊天")).toBeEnabled({ timeout: 60_000 });
}

async function startNewChat(page: Page, kind: "普通聊天" | "剧本聊天" | "小说剧场") {
  await button(page, "新建聊天").click();
  await expectStep(page, 1, "想聊哪一种？");
  const choice = page.getByRole("radio", { name: kind });
  await choice.click();
  await expect(choice).toBeChecked();
  await button(page, "下一步").click();
}

async function expectStep(page: Page, step: number, title: string) {
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: `第 ${step} 步，共 3 步` })).toBeVisible();
}

/** A line of the summary on the last step. */
const fact = (page: Page, label: string) =>
  page.locator(".chat-setup-fact").filter({ has: page.getByText(label, { exact: true }) });

async function expectOnStageWith(page: Page, character: string) {
  await expect(page).toHaveURL(/#\/chat$/);
  await expect(page.locator(".phone-stage-top-bar__name")).toHaveText(character);
  await expect(page.getByRole("textbox", { name: "输入对白" })).toBeEnabled();
}

async function pick(page: Page, list: string, option: string) {
  await page.getByRole("combobox", { name: list }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("combobox", { name: list })).toContainText(option);
}

/** Keeps what the app hands to this call, for `lastInput`. */
async function recordInput(page: Page, group: "chat" | "novel", method: "launch" | "prepareLaunchPayload") {
  await page.evaluate(
    ([groupName, methodName]) => {
      const platform = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const methods = platform[groupName] as unknown as Record<string, (...args: unknown[]) => unknown>;
      const original = methods[methodName];
      methods[methodName] = (...args) => {
        document.documentElement.dataset.cujInput = JSON.stringify(args[0]);
        return original(...args);
      };
    },
    [group, method] as const,
  );
}

const lastInput = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.cujInput ?? "{}") as unknown);

async function uploadBook(page: Page, title: string, text: string) {
  const chooser = page.waitForEvent("filechooser");
  await button(page, "上传 TXT / PDF 小说").click();
  await (await chooser).setFiles({ buffer: Buffer.from(text), mimeType: "text/plain", name: `${title}.txt` });
  await expect(page.getByRole("radio", { name: title })).toBeChecked();
}

test.describe("CUJ: the phone's list of chats", () => {
  test("offers the latest chat to continue, and opens that one", async ({ page }) => {
    await openChatsTab(page, { pastChats: true });
    const latest = page.getByRole("region", { name: "继续上次" });
    await expect(latest).toContainText("清晨咖啡");
    await expect(latest).not.toContainText("晚间散步");

    await button(latest, "继续聊天").click();
    await expectOnStageWith(page, "Mio");

    // Back in the list it is the running chat, and another one cannot be opened over it.
    await button(page, "返回").click();
    const running = page.getByRole("region", { name: "当前对话" });
    await expect(running).toContainText("清晨咖啡");
    await expect(latest).toHaveCount(0);
    await expect(button(page, "新建聊天")).toBeDisabled();
    const older = page.getByRole("region", { name: "全部聊天" }).getByRole("button", { name: /^晚间散步/ });
    await older.click();
    await expect(page.locator(".toast")).toContainText("结束当前对话后，可以新建或继续其他对话。");
    await expect(running).toContainText("清晨咖啡");

    await button(running, "「清晨咖啡」的更多操作").click();
    await button(page.getByRole("dialog", { name: "清晨咖啡" }), "结束对话").click();
    await button(page.getByRole("dialog", { name: "结束对话" }), "结束对话").click();
    await expect(button(page, "新建聊天")).toBeEnabled();
    await older.click();
    await expectOnStageWith(page, "Nanami");
  });
});

test.describe("CUJ: a new chat on the phone", () => {
  test("an ordinary chat keeps its choices on the way back and starts with the chosen character", async ({ page }) => {
    await openChatsTab(page);
    await startNewChat(page, "普通聊天");
    await expectStep(page, 2, "谁出场？");
    await expect(button(page, "默认叙事模板")).toBeVisible();

    // Nobody was chosen: the step says so and stays.
    await button(page, "下一步").click();
    await expect(page.getByRole("alert")).toHaveText("请至少选择一个角色。");
    await expectStep(page, 2, "谁出场？");

    await button(page, "添加角色").click();
    const cast = page.getByRole("dialog", { name: "添加角色" });
    await button(cast, "Nanami").click();
    await button(cast, "Mio").click();
    await button(cast, "Nanami").click();
    await expect(button(cast, "Mio")).toHaveAttribute("aria-pressed", "true");
    await expect(button(cast, "Nanami")).toHaveAttribute("aria-pressed", "false");
    await button(cast, "完成").click();
    await expect(cast).toHaveCount(0);
    await button(page, "下一步").click();

    await expectStep(page, 3, "可以开始了");
    await expect(fact(page, "类型")).toContainText("普通聊天");
    await expect(fact(page, "出场").getByRole("strong")).toHaveText("Mio");
    await page.getByLabel("聊天名称").fill("海边的下午");
    await page.getByRole("button", { name: /^开场情景/ }).click();
    const scene = page.getByRole("dialog", { name: "开场情景" });
    await scene.getByRole("textbox", { name: "开场情景" }).fill("海边，黄昏。");
    await button(scene, "完成").click();

    // The phone's own back goes one step back, and so does the button.
    await page.goBack();
    await expectStep(page, 2, "谁出场？");
    await expect(button(page, "移除 Mio")).toBeVisible();
    await expect(button(page, "移除 Nanami")).toHaveCount(0);
    await button(page, "上一步").click();
    await expectStep(page, 1, "想聊哪一种？");
    await expect(page.getByRole("radio", { name: "普通聊天" })).toBeChecked();

    await button(page, "下一步").click();
    await expect(button(page, "移除 Mio")).toBeVisible();
    await button(page, "下一步").click();
    await expect(page.getByLabel("聊天名称")).toHaveValue("海边的下午");
    await page.getByRole("button", { name: /^开场情景/ }).click();
    await expect(scene.getByRole("textbox", { name: "开场情景" })).toHaveValue("海边，黄昏。");
    await button(scene, "完成").click();
    await recordInput(page, "chat", "launch");
    await button(page, "开始聊天").click();
    await expectOnStageWith(page, "Mio");
    expect(await lastInput(page)).toMatchObject({ characters: ["Mio"], scenario: "海边，黄昏。" });

    await button(page, "返回").click();
    await expect(page.getByRole("region", { name: "当前对话" })).toContainText("海边的下午");
    await expect(page.getByRole("region", { name: "全部聊天" })).toContainText("普通聊天 · Mio");
  });

  test("what is chosen and typed while the system prompt is being written stays", async ({ page }) => {
    await openChatsTab(page);
    await page.evaluate(() => {
      const { templates } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const { generate } = templates;
      const written: string[] = [];
      templates.generate = async (input) => {
        const template = await generate(input);
        written.push(input.characters.join("+"));
        document.documentElement.dataset.cujWritten = written.join(" ");
        return template;
      };
    });
    await holdCalls(page, "templates.generate");
    await startNewChat(page, "普通聊天");
    await button(page, "添加角色").click();
    const cast = page.getByRole("dialog", { name: "添加角色" });
    await button(cast, "Nanami").click();
    await expectHeldCalls(page, "templates.generate");
    await button(cast, "Mio").click();
    await button(cast, "完成").click();
    await button(page, "下一步").click();
    await page.getByRole("button", { name: /^开场情景/ }).click();
    const scene = page.getByRole("dialog", { name: "开场情景" }).getByRole("textbox", { name: "开场情景" });
    await scene.fill("海边，黄昏。");

    // The prompt for Nanami alone comes first; the one for both is asked for after it.
    await releaseCalls(page, "templates.generate");
    await expect(page.locator("html")).toHaveAttribute("data-cuj-written", "Nanami Nanami+Mio");
    await expect(scene).toHaveValue("海边，黄昏。");
    await button(page.getByRole("dialog", { name: "开场情景" }), "完成").click();
    await expect(fact(page, "出场").getByRole("strong")).toHaveText("Nanami · Mio");
    await recordInput(page, "chat", "launch");
    await button(page, "开始聊天").click();
    await expect(page).toHaveURL(/#\/chat$/);
    expect(await lastInput(page)).toMatchObject({ characters: ["Nanami", "Mio"], scenario: "海边，黄昏。" });
  });

  test("a start that fails keeps the choices, and the next try starts one chat", async ({ page }) => {
    await openChatsTab(page);
    await startNewChat(page, "小说剧场");
    await uploadBook(page, "雾港", "Chapter 1\nThe pier.");
    await button(page, "添加角色映射").click();
    await page.getByLabel("小说角色名 1").fill("守灯人");
    await pick(page, "绑定本地角色 1", "Mio");
    await button(page, "下一步").click();
    await page.getByLabel("剧场名称（可选）").fill("雾港之夜");

    await failNextCall(page, "chat.launch", "语音服务没有启动");
    await button(page, "开始聊天").click();
    const progress = page.getByRole("dialog", { name: "正在准备聊天" });
    await expect(progress.getByRole("alert")).toHaveText("语音服务没有启动");
    await progress.getByRole("contentinfo").getByRole("button", { name: "关闭" }).click();
    await expectStep(page, 3, "可以开始了");
    await expect(page.getByRole("alert")).toHaveText("语音服务没有启动");
    await expect(page.getByLabel("剧场名称（可选）")).toHaveValue("雾港之夜");
    await expect(fact(page, "出场")).toContainText("Mio");

    await holdCalls(page, "chat.launch");
    await button(page, "开始聊天").click();
    await expectHeldCalls(page, "chat.launch");
    await expect(page.locator(".mobile-step-footer").getByRole("button").last()).toBeDisabled();
    await expect(page).toHaveURL(/step=3/);
    await releaseCalls(page, "chat.launch");
    await expectOnStageWith(page, "Mio");
    expect(await callCount(page, "chat.launch")).toBe(2);
  });

  test("a novel chat takes the book, its cast and the starting chapter to the stage", async ({ page }) => {
    await openChatsTab(page);
    await startNewChat(page, "小说剧场");
    await expectStep(page, 2, "读哪本小说？");
    await button(page, "下一步").click();
    await expect(page.getByRole("alert")).toHaveText("请先上传或选一本小说。");

    // An older book comes first in the library, so the chosen one is not what the app would offer by itself.
    await page.evaluate(async () => {
      const { novel } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      await novel.importDocument(new File(["Chapter 1\nThe deck."], "星甲板.txt", { type: "text/plain" }));
    });
    await uploadBook(page, "雾港", "Chapter 1\nThe pier.\nChapter 2\nThe lamp.");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("radio").first()).toContainText("星甲板");
    await button(page, "添加角色映射").click();
    await page.getByLabel("小说角色名 1").fill("守灯人");
    await pick(page, "绑定本地角色 1", "Mio");
    await button(page, "下一步").click();

    await expectStep(page, 3, "可以开始了");
    // The book gives the chat its name while the user has typed none.
    await expect(page.getByLabel("剧场名称（可选）")).toHaveValue("雾港");
    await expect(fact(page, "小说")).toContainText("雾港");
    await expect(fact(page, "出场")).toContainText("Mio");
    await pick(page, "起始章节", "Chapter 2");

    await button(page, "上一步").click();
    await expectStep(page, 2, "读哪本小说？");
    await expect(page.getByRole("radio", { name: "雾港" })).toBeChecked();
    await expect(page.getByLabel("小说角色名 1")).toHaveValue("守灯人");
    await expect(page.getByRole("combobox", { name: "绑定本地角色 1" })).toContainText("Mio");
    await button(page, "下一步").click();
    await expect(page.getByRole("combobox", { name: "起始章节" })).toContainText("Chapter 2");

    await recordInput(page, "novel", "prepareLaunchPayload");
    await button(page, "开始聊天").click();
    await expectOnStageWith(page, "Mio");
    const docId = await page.evaluate(async () => {
      const books = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.novel.listDocuments();
      return books.find((book) => book.manifest.title === "雾港")?.manifest.docId ?? "";
    });
    expect(docId).not.toBe("");
    expect(await lastInput(page)).toMatchObject({
      casting: [{ sourceName: "守灯人", targetCharacter: "Mio" }],
      conversationTitle: "雾港",
      docId,
      startChapterIndex: 1,
    });
  });

  test("a novel chat that runs is the current one in the list, and can be opened again and ended", async ({ page }) => {
    await openChatsTab(page);
    await startNewChat(page, "小说剧场");
    await uploadBook(page, "雾港", "Chapter 1\nThe pier.");
    await button(page, "下一步").click();
    await button(page, "开始聊天").click();
    await expect(page).toHaveURL(/#\/chat$/);

    await button(page, "返回").click();
    const running = page.getByRole("region", { name: "当前对话" });
    await expect(running).toContainText("雾港");
    await expect(button(page, "新建聊天")).toBeDisabled();
    await button(running, "继续聊天").click();
    await expect(page).toHaveURL(/#\/chat$/);

    await button(page, "返回").click();
    await button(running, "「雾港」的更多操作").click();
    await button(page.getByRole("dialog", { name: "雾港" }), "结束对话").click();
    await button(page.getByRole("dialog", { name: "结束对话" }), "结束对话").click();
    await expect(button(page, "新建聊天")).toBeEnabled();
    await expect(running).toHaveCount(0);
  });

  test("another book clears the cast of the one before, also when that cast arrives late", async ({ page }) => {
    await openChatsTab(page);
    // The preview finds nobody in a book; this one finds a character named after it.
    await page.evaluate(() => {
      const { novel } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const extract = novel.extractCast;
      novel.extractCast = async (docId) => ({
        ...(await extract(docId)),
        characters: [
          {
            aliases: [],
            description: "",
            isFirstPerson: false,
            name: `${(await novel.getDocument(docId)).manifest.title}的主角`,
            role: "protagonist",
            suggestedCharacter: "Mio",
          },
        ],
      });
    });
    await startNewChat(page, "小说剧场");
    await uploadBook(page, "雾港", "Chapter 1\nThe pier.");
    await uploadBook(page, "星甲板", "Chapter 1\nThe deck.");
    await button(page, "AI 提取主要角色").click();
    await expect(page.getByLabel("小说角色名 1")).toHaveValue("星甲板的主角");
    await expect(page.getByRole("combobox", { name: "绑定本地角色 1" })).toContainText("Mio");

    // The book that is chosen already keeps its cast.
    await page.getByRole("radio", { name: "星甲板" }).click();
    await expect(page.getByLabel("小说角色名 1")).toHaveValue("星甲板的主角");

    await page.getByRole("radio", { name: "雾港" }).click();
    await expect(page.getByRole("radio", { name: "雾港" })).toBeChecked();
    await expect(page.getByLabel("小说角色名 1")).toHaveCount(0);
    await expect(page.getByText("暂未添加选角映射")).toBeVisible();

    await holdCalls(page, "novel.extractCast");
    await button(page, "AI 提取主要角色").click();
    await expectHeldCalls(page, "novel.extractCast");
    await page.getByRole("radio", { name: "星甲板" }).click();
    await expect(page.getByRole("radio", { name: "星甲板" })).toBeChecked();
    await releaseCalls(page, "novel.extractCast");
    await expect(button(page, "AI 提取主要角色")).toBeEnabled();
    await expect(page.getByLabel("小说角色名 1")).toHaveCount(0);

    await button(page, "下一步").click();
    await expect(fact(page, "小说")).toContainText("星甲板");
    await expect(fact(page, "出场").getByRole("strong")).toHaveText("—");
  });

  test("a story chat is written in the workshop, chosen, starts with its characters, and ends at home", async ({
    page,
  }) => {
    await openChatsTab(page);
    await startNewChat(page, "剧本聊天");
    await expectStep(page, 2, "演哪个剧本？");
    await button(page, "启用剧本模式").click();
    await expect(page.getByText("还没有可游玩的剧本，先创作一个新故事吧。")).toBeVisible();
    await button(page, "下一步").click();
    await expect(page.getByRole("alert")).toHaveText("请先选一个剧本。");

    await button(page, "创作或管理剧本").click();
    await button(page.getByRole("group", { name: "角色" }), "Mio").click();
    await button(page, "开始生成").click();
    await expect(page.getByRole("status").filter({ hasText: "剧本已生成" })).toBeVisible();
    await button(page, "完成").click();
    const story = page.getByRole("radio", { name: "旧校舍的来信 Mio" });
    await story.click();
    await button(page, "下一步").click();

    await expectStep(page, 3, "可以开始了");
    await expect(fact(page, "剧本")).toContainText("旧校舍的来信");
    await expect(fact(page, "出场")).toContainText("Mio");
    await page.getByLabel("聊天名称").fill("第一幕");
    await button(page, "上一步").click();
    await expect(story).toBeChecked();
    await button(page, "下一步").click();
    await expect(page.getByLabel("聊天名称")).toHaveValue("第一幕");

    await button(page, "开始聊天").click();
    await expectOnStageWith(page, "Mio");
    await expect(page.getByText("校门前的邀约")).toBeVisible();
    await button(page, "返回").click();
    await expect(page.getByRole("region", { name: "当前对话" })).toContainText("第一幕");
    await expect(page.getByRole("region", { name: "全部聊天" })).toContainText("剧本聊天 · Mio");

    await giveSessionId(page);
    await goToRoute(page, "/chat");
    await expect(page.getByText("校门前的邀约")).toBeVisible();
    await chooseFromMore(page, "结束聊天");
    await expect(page.getByRole("region", { name: "继续上次" })).toContainText("第一幕");
    await expect(button(page, "新建聊天")).toBeEnabled();
    await expect(page.getByRole("heading", { name: "想聊哪一种？" })).toHaveCount(0);
  });

  test("the last step opened without a choice leads back to the choice", async ({ page }) => {
    await openControlledApp(page, "/settings/templates?tab=new&mode=novel&step=3");
    await expect(page.getByRole("heading", { name: "读哪本小说？" })).toBeVisible({ timeout: 60_000 });
    await expectStep(page, 2, "读哪本小说？");
    await expect(button(page, "开始聊天")).toHaveCount(0);

    await goToRoute(page, "/settings/templates?tab=new&mode=story&step=3");
    await expectStep(page, 2, "演哪个剧本？");
    await expect(button(page, "开始聊天")).toHaveCount(0);

    // An ordinary chat stays, but cannot start without a character.
    await goToRoute(page, "/settings/templates?tab=new&mode=normal&step=3");
    await expectStep(page, 3, "可以开始了");
    await expect(page.getByRole("alert")).toHaveText("请至少选择一个角色。");
    await expect(button(page, "开始聊天")).toBeDisabled();
  });
});
