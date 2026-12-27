import { expect, test, type Locator, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { callCount, goToRoute, openControlledApp } from "./controlledApp";
import { button, chooseFromMore, drawer, giveSessionId, message, more, openStage, usagePage } from "./phoneStage";

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };
/** Whom the stand-in for the Android app tells about its back key. */
type AndroidWindow = Window & { CUJ_BACK_KEY: Map<number, () => void> };

test.setTimeout(90_000);
test.use({ hasTouch: true, viewport: { height: 844, width: 390 } });

/** The stage with a chat that really runs. */
async function openRunningStage(page: Page) {
  await openControlledApp(page, "/settings/more");
  await page.evaluate(async () => {
    const { chat } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    const characters = ["Nanami"];
    await chat.launch({ backgroundName: "", characters, historyPath: "", templateId: "", templateName: "晚间散步" });
  });
  await giveSessionId(page);
  await goToRoute(page, "/chat");
  await expect(more(page)).toBeVisible({ timeout: 60_000 });
}

/** A camera and a screen that show changing colours, as a test computer has neither to offer. */
async function giveCamera(page: Page) {
  await page.addInitScript(() => {
    const picture = async () => {
      const canvas = Object.assign(document.createElement("canvas"), { height: 240, width: 320 });
      const context = canvas.getContext("2d")!;
      let hue = 0;
      window.setInterval(() => {
        context.fillStyle = `hsl(${(hue += 9) % 360} 60% 50%)`;
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 100);
      return canvas.captureStream(10);
    };
    navigator.mediaDevices.getUserMedia = picture;
    navigator.mediaDevices.getDisplayMedia = picture;
  });
}

/** The preview takes files but gives none back; this keeps them, as the computer does. */
async function keepUploads(page: Page) {
  await page.evaluate(() => {
    const { chat } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    chat.uploadAttachments = async (files) => ({
      attachments: files.map(({ name, type }) => ({
        kind: type.startsWith("image/") ? "image" : "file",
        name,
        path: `uploads/${name}`,
      })),
    });
  });
}

/** From now on, the page lists the kinds of commands the stage sends. */
async function listCommands(page: Page) {
  await page.evaluate(() => {
    const { chat } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
    const { command } = chat;
    document.documentElement.dataset.cujCommands = "";
    chat.command = (sent) => {
      document.documentElement.dataset.cujCommands += `${sent.type} `;
      return command(sent);
    };
  });
}

/** One finger across the drawer, from one x to another. */
async function swipe(page: Page, from: number, to: number, y: number) {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { touchPoints: [{ x: from, y }], type: "touchStart" });
  for (let step = 1; step <= 10; step += 1) {
    const x = from + ((to - from) * step) / 10;
    await session.send("Input.dispatchTouchEvent", { touchPoints: [{ x, y }], type: "touchMove" });
  }
  await session.send("Input.dispatchTouchEvent", { touchPoints: [], type: "touchEnd" });
}

test.describe("CUJ: talking on the phone's stage", () => {
  test("a message shows up, gets its reply, and both are in the history", async ({ page }) => {
    await page.clock.install();
    await openStage(page);
    const name = page.locator(".dialog-layer__name");
    const line = page.locator(".dialog-layer__text");
    await expect(button(page, "发送")).toBeDisabled();
    await message(page).fill("今天去看海吗？");

    // The clock stands still, so the line of the user does not run off before it is seen.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await button(page, "发送").click();
    await page.clock.runFor(600);
    await expect(name).toHaveText("你");
    await expect(line).toHaveText("今天去看海吗？");
    await expect(message(page)).toHaveValue("");
    await expect(page.getByRole("list", { name: "对话选项" })).toHaveCount(0);

    await page.clock.runFor(3000);
    await expect(name).toHaveText("Nanami");
    await expect(line).toHaveText("收到：今天去看海吗？");
    await page.clock.resume();

    await button(page, "历史").click();
    const history = page.getByRole("dialog", { name: "对话历史记录" });
    await expect(history.getByText("今天去看海吗？", { exact: true })).toBeVisible();
    await expect(history.getByText("收到：今天去看海吗？", { exact: true })).toBeVisible();
  });

  test("the icons under the input add a picture and a photo to the message", async ({ page }) => {
    await giveCamera(page);
    await openStage(page);
    await keepUploads(page);

    const chooser = page.waitForEvent("filechooser");
    await button(page, "图片").click();
    const picture = (name: string) => ({ buffer: Buffer.from("picture"), mimeType: "image/png", name });
    await (await chooser).setFiles([picture("sea.png"), picture("wrong.png")]);
    // A picture alone is enough to send; one that was picked by mistake can go again.
    await expect(button(page, "移除附件 sea.png")).toBeVisible();
    await expect(button(page, "发送")).toBeEnabled();
    await button(page, "移除附件 wrong.png").click();
    await expect(button(page, "移除附件 wrong.png")).toHaveCount(0);

    await button(page, "拍照").click();
    const camera = page.getByRole("dialog", { name: "拍照" });
    await button(camera, "拍摄").click();
    await expect(camera.getByRole("img", { name: "已拍摄的照片预览" })).toBeVisible();
    await button(camera, "使用照片").click();
    await expect(page.getByRole("button", { name: /^移除附件 photo-/ })).toBeVisible();

    await message(page).fill("海边");
    await button(page, "发送").click();
    await expect(page.locator(".dialog-layer__text")).toHaveText(
      /^收到：海边\s*\[image: sea\.png\] \[image: photo-.+\.jpg\]$/,
    );
    await expect(page.getByRole("button", { name: /^移除附件/ })).toHaveCount(0);
  });

  test("auto-play goes on by itself after a finished line, and only while it is on", async ({ page }) => {
    await page.clock.install();
    await openStage(page);
    await listCommands(page);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const commands = page.locator("html");
    const auto = button(page, "自动播放");
    const talk = async (text: string) => {
      await message(page).fill(text);
      await button(page, "发送").click();
      await page.clock.runFor(8000);
      await expect(page.locator(".dialog-layer__text")).toHaveText(`收到：${text}`);
    };

    await talk("你好");
    await expect(commands).toHaveAttribute("data-cuj-commands", "send-message ");
    await auto.click();
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    await page.clock.runFor(8000);
    await expect(commands).toHaveAttribute("data-cuj-commands", "send-message dialog-advance ");

    await auto.click();
    await expect(auto).not.toHaveAttribute("aria-pressed", "true");
    await talk("再见");
    await expect(commands).toHaveAttribute("data-cuj-commands", "send-message dialog-advance send-message ");
  });

  test("voice input switches on and off, and the numbers open under the name", async ({ page }) => {
    await openStage(page);
    await button(page, "恢复识别").click();
    await expect(button(page, "暂停识别")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".phone-stage-top-bar__status")).toContainText("聆听中");
    await button(page, "暂停识别").click();
    await expect(button(page, "恢复识别")).toBeVisible();
    await expect(page.locator(".phone-stage-top-bar__status")).toContainText("已暂停");

    // The bar has room for two numbers; the panel shows them all.
    await page.getByRole("button", { name: /^展开角色状态/ }).click();
    const numbers = page.getByRole("region", { name: "角色状态" });
    await expect(numbers.getByRole("status")).toHaveText(["72 / 100", "38 / 100", "320"]);
    await page.getByRole("button", { name: /^收起角色状态/ }).click();
    await expect(numbers).toHaveCount(0);
  });
});

test.describe("CUJ: the drawer of the phone's stage", () => {
  test("opens from below, under the input, in two pages that turn by a swipe and by the dots", async ({ page }) => {
    await openStage(page);
    const input = page.locator(".input-layer");
    const before = (await input.boundingBox())!;
    await more(page).click();
    await expect(drawer(page)).toBeFocused();
    // It reaches the bottom of the screen, and the input stands on top of it.
    await expect
      .poll(async () => {
        const [above, below] = [(await input.boundingBox())!, (await drawer(page).boundingBox())!];
        return Math.abs(above.y + above.height - below.y);
      })
      .toBeLessThan(2);
    const opened = (await drawer(page).boundingBox())!;
    expect(opened.y + opened.height).toBeGreaterThan(820);
    expect((await input.boundingBox())!.y).toBeLessThan(before.y - 200);

    const first = button(drawer(page), "聊天设置");
    const last = button(drawer(page), "结束聊天");
    const dots = drawer(page).locator(".phone-stage-drawer__dots");
    const current = dots.locator(".phone-stage-drawer__dot").nth(1);
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(last).not.toBeInViewport();

    const middle = opened.y + opened.height / 2;
    await swipe(page, 330, 60, middle);
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(first).not.toBeInViewport();
    await expect(current).toHaveAttribute("data-current", "true");
    await swipe(page, 60, 330, middle);
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(last).not.toBeInViewport();
    await dots.click();
    await expect(last).toBeInViewport({ ratio: 1 });

    // It opens at its first page again, and then the input is back where it was.
    await more(page).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect.poll(async () => Math.round((await input.boundingBox())!.y)).toBe(Math.round(before.y));
    await more(page).click();
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(last).not.toBeInViewport();
  });

  test("every entry opens what it names, and the stage comes back afterwards", async ({ page }) => {
    await giveCamera(page);
    await openRunningStage(page);
    await more(page).click();
    const entries = "重试回复 聊天设置 界面主题 用量 智能助手 权限等级 界面设置 文件 视频通话 共享屏幕 结束聊天";
    await expect(drawer(page).getByRole("button")).toHaveText(entries.split(" "));
    await more(page).click();

    const stagePage = page.locator(".mobile-stage-page");
    const themes = page.getByRole("dialog", { name: "聊天主题" });
    const looks = page.getByRole("dialog", { name: "聊天界面设置" });
    const assistant = page.getByRole("region", { name: "助手工作窗口" });
    const call = page.getByRole("region", { name: "实时视频通话" });
    // The entry, what it opens, something only that shows, and the button that closes it.
    const panels: Array<[string, Locator, Locator, string]> = [
      ["聊天设置", stagePage, stagePage.getByRole("checkbox", { name: "堆叠连续消息" }), "返回"],
      ["界面主题", themes, themes.getByText("星海琉璃"), "关闭"],
      ["用量", usagePage(page), usagePage(page).getByRole("heading", { name: "接口明细" }), "返回"],
      ["智能助手", assistant, assistant.getByText("助手现在没有任务。"), "关闭助手工作窗口"],
      ["权限等级", stagePage, stagePage.getByRole("radio", { name: /^手动/ }), "返回"],
      ["界面设置", looks, looks.getByRole("slider", { name: "文字显示速度" }), "关闭"],
      ["视频通话", call, call.getByText("前置摄像头"), "挂断"],
    ];
    for (const [entry, panel, shows, close] of panels) {
      await test.step(entry, async () => {
        await expect(panel).toHaveCount(0);
        await chooseFromMore(page, entry);
        await expect(shows).toBeVisible();
        await button(panel, close).click();
        await expect(panel).toHaveCount(0);
        await expect(message(page)).toBeInViewport();
        await expect(more(page)).toHaveAttribute("aria-expanded", "false");
      });
    }

    await test.step("文件", async () => {
      await keepUploads(page);
      const chooser = page.waitForEvent("filechooser");
      await chooseFromMore(page, "文件");
      await (await chooser).setFiles({ buffer: Buffer.from("notes"), mimeType: "text/plain", name: "notes.txt" });
      await button(page, "移除附件 notes.txt").click();
    });

    await test.step("共享屏幕", async () => {
      await chooseFromMore(page, "共享屏幕");
      await expect(page.locator(".toast").filter({ hasText: "已开始共享屏幕" })).toBeVisible();
      await chooseFromMore(page, "停止共享");
      await expect(page.locator(".toast").filter({ hasText: "屏幕共享已结束" })).toBeVisible();
    });

    await test.step("重试回复", async () => {
      await listCommands(page);
      await chooseFromMore(page, "重试回复");
      await expect(page.locator("html")).toHaveAttribute("data-cuj-commands", "reroll ");
    });

    await test.step("结束聊天", async () => {
      await chooseFromMore(page, "结束聊天");
      await expect(page).toHaveURL(/#\/settings\/templates/);
      await expect(page.getByRole("region", { name: "继续上次" })).toContainText("晚间散步");
      await expect(button(page, "新建聊天")).toBeEnabled();
      expect(await callCount(page, "chat.close")).toBe(1);
    });
  });

  test("typed text stays through the drawer and its panels, and the drawer makes room for typing", async ({ page }) => {
    await openStage(page);
    await message(page).fill("还没有发出去的话");
    await more(page).click();
    await expect(drawer(page)).toBeVisible();
    await more(page).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(message(page)).toHaveValue("还没有发出去的话");

    // A tap on the picture behind only puts the drawer away; the choices are still there to be made.
    await more(page).click();
    await page.touchscreen.tap(195, 110);
    await expect(drawer(page)).toHaveCount(0);
    await expect(page.getByRole("list", { name: "对话选项" }).getByRole("button")).toHaveCount(3);

    await chooseFromMore(page, "聊天设置");
    await button(page.locator(".mobile-stage-page"), "返回").click();
    await expect(message(page)).toHaveValue("还没有发出去的话");

    // Tapping the message puts the drawer away, and typing goes on where it was.
    await more(page).click();
    await expect(drawer(page)).toBeFocused();
    await message(page).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(message(page)).toBeFocused();
    await message(page).press("End");
    await message(page).pressSequentially("，现在发");
    await button(page, "发送").click();
    await expect(page.locator(".dialog-layer__text")).toHaveText("收到：还没有发出去的话，现在发");
  });
});

test.describe("CUJ: the back key on the phone's stage", () => {
  // The Android app hands the back key to the page while a layer is open. This stands in for the app, on a phone
  // that is connected to a computer, so that the assistant is there too.
  test.use({ userAgent: "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile" });

  async function standInForAndroid(page: Page) {
    await page.addInitScript(() => {
      const callbacks = new Map<number, (event: unknown) => void>();
      const app = window as unknown as AndroidWindow & Record<string, unknown>;
      app.CUJ_BACK_KEY = new Map();
      const remote = { mode: "remote-pc", transportType: "lan", url: location.origin };
      localStorage.setItem("shinsekai-remote-bridge-v1", JSON.stringify(remote));
      app.ShinsekaiAndroid = {
        isAvailable: () => true,
        isP2pKeepaliveRunning: () => false,
        setP2pKeepalive: () => undefined,
        updateFloatingState: () => undefined,
      };
      app.__TAURI_INTERNALS__ = {
        invoke: async (command: string, args: { channelId: number; handler: { id: number } }) => {
          if (command === "plugin:app|remove_listener") app.CUJ_BACK_KEY.delete(args.channelId);
          if (command === "plugin:app|register_listener") {
            const { id } = args.handler;
            let index = 0;
            app.CUJ_BACK_KEY.set(id, () => callbacks.get(id)!({ index: index++, message: { canGoBack: true } }));
          }
          return null;
        },
        transformCallback: (callback: (event: unknown) => void) => callbacks.set(callbacks.size + 1, callback).size,
      };
    });
  }

  /** The key as the app handles it: to the page while the page asks for it, else one page back. */
  async function pressBack(page: Page, { heldByPage }: { heldByPage: boolean }) {
    const listeners = () => page.evaluate(() => (window as unknown as AndroidWindow).CUJ_BACK_KEY.size);
    await expect.poll(listeners).toBe(heldByPage ? 1 : 0);
    if (!heldByPage) await page.goBack();
    else await page.evaluate(() => (window as unknown as AndroidWindow).CUJ_BACK_KEY.forEach((press) => press()));
  }

  test("closes only the top layer, and leaves the stage when nothing is open", async ({ page }) => {
    await standInForAndroid(page);
    await openControlledApp(page, "/settings/templates");
    await expect(button(page, "新建聊天")).toBeVisible({ timeout: 60_000 });
    await goToRoute(page, "/chat");
    await expect(more(page)).toBeVisible();
    await message(page).fill("还没有发出去的话");

    // A question over a panel: first the question, then the panel. Nothing was agreed to.
    await button(page, "历史").click();
    const history = page.getByRole("dialog", { name: "对话历史记录" });
    await button(history, "回溯到上一条").click();
    const question = page.getByRole("dialog", { name: "回溯历史" });
    await expect(question).toBeVisible();
    await pressBack(page, { heldByPage: true });
    await expect(question).toHaveCount(0);
    await expect(history).toContainText("共 3 条记录");
    await pressBack(page, { heldByPage: true });
    await expect(history).toHaveCount(0);

    // The drawer over the assistant's window: first the drawer, then the window.
    await chooseFromMore(page, "智能助手");
    const assistant = page.getByRole("region", { name: "助手工作窗口" });
    await expect(assistant).toBeVisible();
    await more(page).click();
    await expect(drawer(page)).toBeVisible();
    await pressBack(page, { heldByPage: true });
    await expect(drawer(page)).toHaveCount(0);
    await expect(assistant).toBeVisible();
    await pressBack(page, { heldByPage: true });
    await expect(assistant).toHaveCount(0);
    await expect(message(page)).toHaveValue("还没有发出去的话");

    for (const [entry, panel] of [
      ["用量", usagePage(page)],
      ["连接电脑", page.getByRole("dialog", { name: "连接电脑" })],
    ] as const) {
      await chooseFromMore(page, entry);
      await expect(panel).toBeVisible();
      await pressBack(page, { heldByPage: true });
      await expect(panel).toHaveCount(0);
    }

    await pressBack(page, { heldByPage: false });
    await expect(page).toHaveURL(/#\/settings\/templates/);
  });
});
