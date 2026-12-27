import { expect, test, type Page } from "@playwright/test";

import {
  callCount,
  expectHeldCalls,
  failNextCall,
  goToRoute,
  holdCalls,
  openControlledApp,
  releaseCalls,
} from "./controlledApp";

declare global {
  interface Window {
    /** What was sent to a character since the app started, first to last. */
    CUJ_ASKED: object[];
    /** The assistant's job in the hand-over journeys. */
    CUJ_JOB: { ask: () => void; told: string[] };
  }
}

const JOB = "没有声音，帮我查原因";

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("shinsekai-onboarding-seen", "true"));
  await page.route("https://api.github.com/**", (route) => route.fulfill({ json: { stargazers_count: 12 } }));
});

/** Changes who there is to talk to, before every start of the app. The sample data has Nanami alone. */
async function setCast(page: Page, change: { add?: string; remove?: string }) {
  await page.addInitScript(({ add, remove }) => {
    interface Platform {
      characters: { delete: (name: string) => Promise<void>; save: (character: object) => Promise<unknown> };
    }
    let platform: Platform | undefined;
    Object.defineProperty(window, "__SHINSEKAI_IPC__", {
      configurable: true,
      get: () => platform,
      set: (created: Platform) => {
        platform = created;
        if (remove) void created.characters.delete(remove);
        if (add) {
          const character = { character_setting: "", color: "#88aaff", name: add, sprite_prefix: "cuj", sprites: [] };
          void created.characters.save({ ...character, id: `cuj-${add}` });
        }
      },
    });
  }, change);
}

/** Starts the app and shows a page of it; a second call is the app started anew. */
async function openApp(page: Page, route = "/settings/templates") {
  await page.goto("about:blank");
  await openControlledApp(page, route);
  await expect(page.getByRole("button", { name: /快速对话/ })).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => {
    type Talk = (input: object) => Promise<unknown>;
    const { agent } = (window as unknown as { __SHINSEKAI_IPC__: { agent: { talkToCharacter: Talk } } })
      .__SHINSEKAI_IPC__;
    const talk = agent.talkToCharacter;
    window.CUJ_ASKED = [];
    agent.talkToCharacter = (input) => {
      window.CUJ_ASKED.push(input);
      return talk(input);
    };
  });
}

/** The sample answer is the same whoever is asked, so this tells who it was. */
const asked = (page: Page) => page.evaluate(() => window.CUJ_ASKED);

const avatar = (page: Page, name: string) => page.getByRole("button", { name: `和${name}快速对话`, exact: true });

function talkWindow(page: Page) {
  const talk = page.getByRole("dialog", { name: "快速对话" });
  const log = talk.getByRole("log", { name: "对话内容" });
  return {
    box: talk.getByRole("textbox", { name: "说点什么" }),
    close: talk.getByRole("button", { name: "关闭", exact: true }),
    log,
    said: (text: string) => log.locator(".talk__line--user").filter({ hasText: text }),
    talk,
  };
}

/** What the sample character answers to small talk. */
const echo = (text: string) => `这里是预览，我只会重复你的话：${text}`;

async function say(page: Page, text: string) {
  const { box } = talkWindow(page);
  await box.fill(text);
  await box.press("Enter");
}

/**
 * The preview's own job is over at once and never asks. This one reads the log, waits for `CUJ_JOB.ask()`,
 * and ends the way its question is answered.
 */
async function letAssistantAsk(page: Page) {
  await page.evaluate((title) => {
    type Input = { inputRequestId: string; value: unknown };
    const { agent } = (window as unknown as { __SHINSEKAI_IPC__: { agent: Record<string, unknown> } })
      .__SHINSEKAI_IPC__;
    const scope = { conversationId: "cuj-talk", branchId: "main" };
    const timestamp = new Date().toISOString();
    const task = {
      taskId: "cuj-job",
      sessionId: "cuj-session",
      requestId: "cuj-request",
      input: { text: title },
      status: "running",
      createdAt: timestamp,
      updatedAt: timestamp,
      result: null as object | null,
      error: null,
      origin: { kind: "roleplay", callerId: "roleplay:cuj", ...scope },
    };
    const events: Array<{ eventSeq: number }> = [];
    const report = (type: string, payload: object) =>
      events.push({
        ...{ taskId: task.taskId, schemaVersion: 1, timestamp, type, payload },
        eventSeq: events.length + 1,
      });
    const reading = { activityId: "read", kind: "tool", name: "logs.read", target: "app.log" };
    let begun = false;
    const finish = (status: string, summary: string) => {
      task.status = status;
      task.result = { summary, artifacts: [], effects: [], warnings: [] };
      report("task.completed", { status });
    };
    window.CUJ_JOB = {
      ask: () => {
        report("activity.updated", { ...reading, status: "succeeded" });
        task.status = "waiting_input";
        report("input.requested", {
          inputRequestId: "cuj-question",
          kind: "confirmation",
          question: "Allow this change?",
          options: [],
          expiresAt: null,
          messageKey: "agent.confirm.hostWrite",
          messageParams: { detail: "打开语音服务", operation: "app.config" },
        });
      },
      told: [],
    };
    Object.assign(agent, {
      talkToCharacter: async () => {
        begun = true;
        report("activity.updated", { ...reading, status: "running" });
        return { reply: "我请助手去看看。" };
      },
      listTalkTasks: async () => ({ scope, tasks: begun ? [structuredClone(task)] : [] }),
      readEvents: async (taskId: string, afterSeq: number) => ({
        taskId,
        events: structuredClone(events.filter((event) => event.eventSeq > afterSeq)),
        nextSeq: events.length,
      }),
      respondInput: async (_taskId: string, { inputRequestId, value }: Input) => {
        report("input.resolved", { answer: { inputRequestId, value } });
        finish("succeeded", value === true ? "语音服务已经打开" : "什么都没有改动");
        return structuredClone(task);
      },
      cancelTask: async () => {
        finish("cancelled", "");
        return { accepted: true, task: structuredClone(task) };
      },
      tellTalkResult: async (taskId: string) => {
        window.CUJ_JOB.told.push(taskId);
        return { reply: task.status === "succeeded" ? "助手看完了。" : "" };
      },
    });
  }, JOB);
}

const letItAsk = (page: Page) => page.evaluate(() => window.CUJ_JOB.ask());

test("answers a sentence in the small window without starting a chat", async ({ page }) => {
  await openApp(page);
  const { box, log, said, talk } = talkWindow(page);
  await expect(talk).toHaveCount(0);
  await avatar(page, "Nanami").click();
  await expect(box).toBeFocused();
  // Shift+Enter goes on writing, Enter sends.
  await page.keyboard.type("你好");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("在吗");
  await expect(box).toHaveValue("你好\n在吗");
  await expect(said("你好")).toHaveCount(0);

  await holdCalls(page, "agent.talkToCharacter");
  await page.keyboard.press("Enter");
  await expect(said("在吗")).toHaveCount(1);
  await expect(box).toHaveValue("");
  await expect(log.getByRole("status", { name: "Nanami正在想" })).toBeVisible();
  await expect(log).not.toContainText(echo(""));
  await releaseCalls(page, "agent.talkToCharacter");
  await expect(log).toContainText(echo("你好"));
  await expect(log.getByRole("status")).toHaveCount(0);
  expect(await asked(page)).toMatchObject([{ fresh: true, name: "Nanami", text: "你好\n在吗" }]);

  await expect(page).toHaveURL(/#\/settings\/templates$/);
  await expect(page.getByRole("heading", { name: "聊天", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^当前正在聊天/ })).toHaveCount(0);
  await expect(page.locator(".conversation-card")).toHaveCount(0);
  expect(await callCount(page, "chat.launch")).toBe(0);
});

test("remembers who was picked, also when the app starts again", async ({ page }) => {
  await setCast(page, { add: "Haru" });
  await openApp(page);
  const { box, close, log, talk } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await say(page, "你好");
  await expect(log).toContainText(echo("你好"));
  await talk.getByRole("button", { name: "Nanami", exact: true }).click();
  await expect(talk.getByRole("radio", { name: "Nanami" })).toBeChecked();
  await talk.getByText("Haru", { exact: true }).click();
  await expect(talk.getByRole("radiogroup")).toHaveCount(0);
  await expect(talk.getByRole("button", { name: "Haru", exact: true })).toBeVisible();
  // It is another conversation, with nothing in it yet.
  await expect(log).not.toContainText("你好");

  await close.click();
  await expect(talk).toBeHidden();
  await avatar(page, "Haru").click();
  await expect(talk.getByRole("button", { name: "Haru", exact: true })).toBeVisible();
  await expect(box).toBeFocused();
  await say(page, "在吗");
  await expect(log).toContainText(echo("在吗"));
  expect(await asked(page)).toMatchObject([
    { fresh: true, name: "Nanami", text: "你好" },
    { fresh: true, name: "Haru", text: "在吗" },
  ]);

  await openApp(page, "/settings/characters");
  await avatar(page, "Haru").click();
  await expect(talk.getByRole("button", { name: "Haru", exact: true })).toBeVisible();
  await say(page, "又是我");
  await expect(log).toContainText(echo("又是我"));
  expect(await asked(page)).toMatchObject([{ fresh: true, name: "Haru", text: "又是我" }]);
});

test("keeps an unfinished sentence while it is closed and on another page", async ({ page }) => {
  await openApp(page);
  const { box, close, log, said, talk } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await say(page, "你好");
  await expect(log).toContainText(echo("你好"));
  await box.fill("我想问的是");
  await close.click();
  await expect(talk).toBeHidden();
  await goToRoute(page, "/settings/characters");
  await expect(page).toHaveURL(/#\/settings\/characters/);
  await avatar(page, "Nanami").click();
  await expect(box).toHaveValue("我想问的是");
  await expect(said("我想问的是")).toHaveCount(0);
  await expect(log).toContainText(echo("你好"));

  // Escape closes it as well and gives the keyboard back to the picture.
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(talk).toBeHidden();
  await expect(avatar(page, "Nanami")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("我想问的是");
  await box.press("Enter");
  await expect(said("我想问的是")).toHaveCount(1);
  await expect(log).toContainText(echo("我想问的是"));
});

for (const { button, result } of [
  { button: "确认", result: "语音服务已经打开" },
  { button: "拒绝", result: "什么都没有改动" },
]) {
  test(`shows a job's steps and its question in the same window, answered with ${button}`, async ({ page }) => {
    await openApp(page);
    await letAssistantAsk(page);
    const { close, log, talk } = talkWindow(page);
    await avatar(page, "Nanami").click();
    await talk.getByRole("button", { name: JOB }).click();
    await expect(log).toContainText("我请助手去看看。");
    const job = log.getByRole("article", { name: JOB });
    await expect(job).toContainText("运行中");
    await job.getByRole("button", { name: "看它怎么做" }).click();
    const step = job.getByRole("list", { name: "思考和操作过程" }).getByRole("listitem");
    await expect(step).toContainText("读取日志");
    await expect(step).toContainText("app.log");
    await expect(step.getByRole("img", { name: "运行中" })).toBeVisible();

    // The question comes while the window is closed; the picture says so.
    await close.click();
    await letItAsk(page);
    await page.getByRole("button", { name: "和Nanami快速对话 · 有新消息" }).click();
    await expect(avatar(page, "Nanami")).toBeVisible();
    await expect(job).toContainText("等待答复");
    const question = job.getByRole("region", { name: "需要你的答复" });
    await expect(question).toContainText("打开语音服务");
    await expect(job.getByRole("region", { name: "结果" })).toHaveCount(0);
    await question.getByRole("button", { name: button }).click();

    await expect(question).toHaveCount(0);
    await expect(job).toContainText("已完成");
    await expect(job.getByRole("region", { name: "结果" })).toHaveText(result);
    await expect(log.locator(".talk__line--character").last()).toHaveText("助手看完了。");
    // All of it stayed in the one window, and the result is told once.
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page).toHaveURL(/#\/settings\/templates$/);
    expect(await page.evaluate(() => window.CUJ_JOB.told)).toEqual(["cuj-job"]);
  });
}

test("stops a job from the window", async ({ page }) => {
  await openApp(page);
  await letAssistantAsk(page);
  const { box, log } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await say(page, JOB);
  const job = log.getByRole("article", { name: JOB });
  await expect(job).toContainText("运行中");
  await job.getByRole("button", { name: "停止" }).click();
  await expect(job).toContainText("已停止");
  await expect(job.getByRole("button", { name: "停止" })).toHaveCount(0);
  await job.getByRole("button", { name: "隐藏这张卡片" }).click();
  await expect(job).toHaveCount(0);
  await expect(box).toBeFocused();
});

test("offers to try again after a failed answer and does not lose the sentence", async ({ page }) => {
  await openApp(page);
  const { box, log, said } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await failNextCall(page, "agent.talkToCharacter", "等了太久没有回应");
  await say(page, "你好");
  const failure = log.getByRole("alert");
  await expect(failure).toContainText("等了太久没有回应");
  await expect(said("你好")).toHaveCount(1);
  await failure.getByRole("button", { name: "重试" }).click();
  await expect(log).toContainText(echo("你好"));
  await expect(failure).toHaveCount(0);
  await expect(said("你好")).toHaveCount(1);
  await expect(box).toBeFocused();

  // Writing on instead takes the unanswered line along.
  await failNextCall(page, "agent.talkToCharacter", "等了太久没有回应");
  await say(page, "没声音了");
  await expect(failure).toBeVisible();
  await say(page, "在吗");
  await expect(log.locator(".talk__line--character").last()).toHaveText(/没声音了\s*在吗$/);
  await expect(failure).toHaveCount(0);
  await expect(said("没声音了")).toHaveCount(1);
});

test("marks the picture when an answer comes while the window is closed", async ({ page }) => {
  await openApp(page);
  const { close, log, talk } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await holdCalls(page, "agent.talkToCharacter");
  await say(page, "你好");
  await expectHeldCalls(page, "agent.talkToCharacter");
  await close.click();
  await expect(talk).toBeHidden();
  await expect(avatar(page, "Nanami")).toBeVisible();
  await releaseCalls(page, "agent.talkToCharacter");
  await page.getByRole("button", { name: "和Nanami快速对话 · 有新消息" }).click();
  await expect(log).toContainText(echo("你好"));
  await expect(avatar(page, "Nanami")).toBeVisible();
});

test("does not give a late answer to the next character", async ({ page }) => {
  await setCast(page, { add: "Haru" });
  await openApp(page);
  const { box, log, talk } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await holdCalls(page, "agent.talkToCharacter");
  await say(page, "只问你");
  await expectHeldCalls(page, "agent.talkToCharacter");
  await talk.getByRole("button", { name: "Nanami", exact: true }).click();
  await talk.getByText("Haru", { exact: true }).click();
  await expect(box).toBeFocused();
  await say(page, "你好");
  await expect(log.getByRole("status", { name: "Haru正在想" })).toBeVisible();
  await expectHeldCalls(page, "agent.talkToCharacter", 2);
  await releaseCalls(page, "agent.talkToCharacter");
  await expect(log).toContainText(echo("你好"));
  await expect(log.locator(".talk__line")).toHaveCount(2);
  await expect(log).not.toContainText("只问你");
  expect(await asked(page)).toMatchObject([
    { fresh: true, name: "Nanami", text: "只问你" },
    { fresh: true, name: "Haru", text: "你好" },
  ]);
});

test("leads to the guide when there is nobody to talk to", async ({ page }) => {
  await setCast(page, { remove: "Nanami" });
  await openApp(page);
  await page.getByRole("button", { name: "快速对话", exact: true }).click();
  const { box, talk } = talkWindow(page);
  await expect(talk.getByRole("heading", { name: "还没有角色" })).toBeVisible();
  await expect(box).toHaveCount(0);
  await talk.getByRole("button", { name: "去选角色" }).click();
  await expect(talk).toBeHidden();
  await expect(page.getByRole("heading", { name: "请来第一个角色" })).toBeVisible();
});

test("leads to the guide when no AI is connected", async ({ page }) => {
  await openApp(page);
  await page.evaluate(async () => {
    const url = "/src/shared/platform/errors.ts";
    const { PlatformRequestError } = await import(/* @vite-ignore */ url);
    const { agent } = (window as unknown as { __SHINSEKAI_IPC__: { agent: Record<string, unknown> } })
      .__SHINSEKAI_IPC__;
    agent.talkToCharacter = async () => {
      throw new PlatformRequestError("not configured", 400, "llm_config_incomplete");
    };
  });
  const { log, said, talk } = talkWindow(page);
  await avatar(page, "Nanami").click();
  await say(page, "你好");
  const failure = log.getByRole("alert");
  await expect(failure).toContainText("LLM 配置不完整");
  await expect(failure.getByRole("button", { name: "重试" })).toHaveCount(0);
  await failure.getByRole("button", { name: "去连上 AI" }).click();
  await expect(talk).toBeHidden();
  await expect(page.getByRole("heading", { name: "先连上一个 AI" })).toBeVisible();
  // The sentence is still there after the detour.
  await avatar(page, "Nanami").click();
  await expect(said("你好")).toHaveCount(1);
});
