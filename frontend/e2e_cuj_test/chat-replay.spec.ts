import { expect, test, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";

import { holdReplay, openHistory, openMessagePicker, openReplayStage } from "./replayStage";

test.setTimeout(90_000);
test.use({ actionTimeout: 15_000 });

test.beforeEach(({ page }) => openReplayStage(page));

const topOf = (part: Locator) => part.evaluate((element) => element.getBoundingClientRect().top);
const bottomOf = (part: Locator) => part.evaluate((element) => element.getBoundingClientRect().bottom);

test("selects an inclusive clip through search, locates its end, and preserves live input", async ({ page }) => {
  const history = await openMessagePicker(page);
  await history.getByRole("searchbox").fill("start mark");
  await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
  await history.getByRole("searchbox").fill("end mark");
  await expect(history.getByText("已选 1 条")).toBeVisible();
  await history.getByRole("button", { name: "选到此处", exact: true }).click();
  await expect(history.getByText("已选 5 条")).toBeVisible();
  await history.getByRole("button", { name: "回放", exact: true }).click();
  await expect(history.getByText("第 18–22 条，共 5 条")).toBeVisible();
  await holdReplay(page, true);
  await history.getByRole("button", { name: "直接回放", exact: true }).click();
  const replay = page.locator(".chat-replay-controls");
  const handle = page.getByRole("button", { name: "显示回放控制", exact: true });
  await page.mouse.move(0, 0);
  await expect(replay).toBeHidden();
  await handle.hover();
  await expect(replay).toBeVisible();
  // One slim row right under the input, as wide as it. The live chat's toolbar is away meanwhile.
  await expect(page.getByRole("toolbar", { name: "聊天舞台操作" })).toHaveCount(0);
  const bar = (await page.locator(".chat-replay-player").boundingBox())!;
  const field = (await page.locator(".input-layer").boundingBox())!;
  expect(bar.height).toBeLessThan(38);
  expect(Math.abs(bar.x - field.x)).toBeLessThan(1);
  expect(Math.abs(bar.width - field.width)).toBeLessThan(1);
  expect(bar.y - field.y - field.height).toBeCloseTo(6, 0);
  await page.mouse.move(0, 0);
  await expect(replay).toBeHidden();
  await handle.hover();
  await expect(page.getByRole("toolbar", { name: "聊天工具" }).getByText("回放中", { exact: true })).toBeVisible();
  await expect(page.locator(".input-layer__input")).toBeVisible();
  await expect(page.locator(".input-layer__input")).toBeDisabled();
  await expect(page.locator(".dialog-layer")).toContainText("start mark");
  const position = replay.locator(".chat-replay-position");
  await expect(position).toHaveText("1/5");
  await expect(replay).not.toContainText("Mio · test");
  const portrait = page.getByAltText("Mio", { exact: true });
  await expect(portrait).toBeVisible();
  await expect.poll(() => portrait.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  await replay.getByRole("button", { name: "暂停", exact: true }).click();
  const timeline = replay.getByRole("slider", { name: "回放进度", exact: true });
  await timeline.press("End");
  await expect(position).toHaveText("5/5");
  await timeline.press("Home");
  await expect(position).toHaveText("1/5");
  const track = (await timeline.boundingBox())!;
  const seekCount = () =>
    page.evaluate(() => (window as any).REPLAY_CUJ.controls.filter((control: any) => control.action === "seek").length);
  const beforeDrag = await seekCount();
  await page.mouse.move(track.x + track.width / 4, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + (track.width * 3) / 4, track.y + track.height / 2, { steps: 5 });
  expect(await seekCount()).toBe(beforeDrag);
  await page.mouse.up();
  await expect(position).toHaveText("4/5");
  expect(await seekCount()).toBe(beforeDrag + 1);
  await replay.getByRole("button", { name: "定位", exact: true }).click();
  const locate = page.getByRole("dialog", { name: "定位", exact: true });
  await expect(locate.getByRole("button", { name: "跳转到这里", exact: true })).toHaveCount(5);
  await locate.getByRole("button", { name: "跳转到这里", exact: true }).last().click();
  await handle.hover();
  await expect(position).toHaveText("5/5");
  await holdReplay(page, false);
  await replay.getByRole("button", { name: "播放", exact: true }).click();
  await expect(replay).toContainText("片段回放结束");
  await replay.getByRole("button", { name: "返回历史", exact: true }).click();
  await history.getByRole("button", { name: "关闭", exact: true }).last().click();
  await expect(page.locator(".input-layer__input")).toHaveValue("draft kept");
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.started)).toMatchObject({
    startKey: "key-17",
    endKey: "key-21",
    generate: false,
  });
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.commands)).toEqual([]);
});

test("returning from a replay finds the history as it was left", async ({ page }) => {
  const history = await openMessagePicker(page);
  await history.getByRole("searchbox").fill("line 1");
  const list = history.locator(".chat-history-dialog__body");
  const scrolledTo = () => list.evaluate((element) => element.scrollTop);
  await history.getByRole("checkbox", { name: "选择第 110 条消息" }).click();
  await list.evaluate((element) => element.scrollTo({ top: 120 }));
  await expect.poll(scrolledTo).toBe(120);
  await history.getByRole("button", { name: "回放", exact: true }).click();
  await holdReplay(page, true);
  await history.getByRole("button", { name: "直接回放", exact: true }).click();
  await expect(history).toHaveCount(0);
  await page.getByRole("button", { name: "显示回放控制", exact: true }).hover();
  await page.getByRole("button", { name: "退出回放", exact: true }).click();

  await expect(history.getByRole("searchbox")).toHaveValue("line 1");
  await expect.poll(scrolledTo).toBe(120);

  await history.getByRole("button", { name: "关闭", exact: true }).last().click();
  await expect(history).toHaveCount(0);
  await openHistory(page);
  await expect(history.getByRole("searchbox")).toHaveValue("");
  await expect(history.getByText("line 129", { exact: true })).toBeInViewport();
});

test.describe("on the phone", () => {
  test.use({ hasTouch: true, viewport: { height: 844, width: 390 } });

  test("can skip missing speech while synthesis is pending, and ignores completion after exit", async ({ page }) => {
    const history = await openHistory(page);
    const share = history.getByRole("button", { name: "回放/分享", exact: true });
    await expect(share).toHaveText("回放/分享");
    const archive = (await history.locator(".chat-history__voice-toggle").boundingBox())!;
    const shareBounds = (await share.boundingBox())!;
    expect(shareBounds.x).toBeGreaterThan(archive.x + archive.width);
    expect(shareBounds.y).toBeLessThan(archive.y + archive.height);
    await share.click();
    await history.getByRole("searchbox").fill("start mark");
    await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
    await history.getByRole("button", { name: "回放", exact: true }).click();
    await history.getByRole("checkbox", { name: "补全缺失语音", exact: true }).check();
    await history.getByRole("button", { name: "直接回放", exact: true }).click();
    const replay = page.locator(".chat-replay-controls");
    await page.getByRole("button", { name: "显示回放控制", exact: true }).tap();
    await expect(replay).toBeVisible();
    await expect(replay).toContainText("正在生成本句语音");
    await expect(page.locator(".dialog-layer")).toContainText("start mark");
    expect(await bottomOf(page.locator(".dialog-layer"))).toBeLessThan(await topOf(replay));
    await page.screenshot({ path: test.info().outputPath("replay-mobile.png") });
    await replay.getByRole("button", { name: "跳过本句语音", exact: true }).click();
    await expect(replay).toContainText("片段回放结束");
    await replay.getByRole("button", { name: "回到聊天", exact: true }).click();
    await expect(replay).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).REPLAY_CUJ.cancelled)).toBe(true);
    await page.evaluate(() =>
      (window as any).REPLAY_CUJ.resolvers["key-17"]({
        voiceUrls: ["late.wav"],
        voiceSource: "generated",
        voiceLabel: "Mio",
      }),
    );
    await expect(page.locator(".input-layer__input")).toHaveValue("draft kept");
    await expect(page.locator(".chat-replay-controls")).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).REPLAY_CUJ.requests)).toEqual(["key-17"]);
  });
});

test("types and visibly sends a historical user message without sending a live chat command", async ({ page }) => {
  const history = await openMessagePicker(page);
  await history.getByRole("searchbox").fill("line 16");
  await history.getByRole("checkbox", { name: "选择第 17 条消息" }).click();
  await history.getByRole("searchbox").fill("start mark");
  await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
  await history.getByRole("button", { name: "回放", exact: true }).click();

  // The message is typed for 1.5 s, sent at 1.72 s, and then stays on the stage for 2.4 s.
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await history.getByRole("button", { name: "直接回放", exact: true }).click();
  const input = page.locator(".input-layer__input");
  const dialog = page.locator(".dialog-layer");
  const message = "line 16, can you say hello?";
  await expect(input).toBeDisabled();
  await page.clock.runFor(700);
  await expect(input).toHaveValue(/^line/);
  await expect(input).not.toHaveValue(message);
  await page.clock.runFor(900);
  await expect(input).toHaveValue(message);
  await page.clock.runFor(300);
  await expect(page.getByText("已发送", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(dialog).toContainText(message);
  await page.clock.runFor(1900);
  await expect(dialog).toContainText(message);
  await expect(dialog).not.toContainText("start mark");
  await page.clock.resume();
  await expect(dialog).toContainText("start mark");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("draft kept");
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.commands)).toEqual([]);
});

test("preserves normal history actions and highlights the historical choice read-only", async ({ page }) => {
  const history = await openHistory(page);
  const revert = history.getByRole("button", { name: "回溯到上一条", exact: true });
  const playVoice = history.getByRole("button", { name: "播放语音", exact: true });
  const saveVoice = history.getByRole("button", { name: "保存语音", exact: true });
  // The user's own message can be taken back, and the one line with a voice can be heard and saved.
  for (const action of [revert, playVoice, saveVoice]) await expect(action).toHaveCount(1);
  await playVoice.scrollIntoViewIfNeeded();
  expect(await topOf(playVoice)).toBe(await topOf(saveVoice));
  await history.getByRole("button", { name: "回放/分享", exact: true }).click();
  for (const action of [revert, playVoice, saveVoice]) await expect(action).toHaveCount(0);
  await history.getByRole("searchbox").fill("Left / Right");
  await history.getByRole("checkbox", { name: "选择第 20 条消息" }).click();
  await history.getByRole("button", { name: "回放", exact: true }).click();
  await history.getByRole("button", { name: "直接回放", exact: true }).click();
  await page.getByRole("button", { name: "显示回放控制", exact: true }).hover();
  const choices = page.getByRole("list", { name: "对话选项" });
  await expect(choices.getByRole("button", { name: "Left", exact: true })).toBeDisabled();
  await expect(choices.getByRole("button", { name: /Right.*当时的选择/ })).toBeDisabled();
  expect(await bottomOf(choices)).toBeLessThan(await topOf(page.locator(".chat-replay-controls")));
  await page.screenshot({ path: test.info().outputPath("replay-choice.png") });
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.commands)).toEqual([]);
  await page.evaluate(() => (window as any).__SHINSEKAI_IPC__.chat.cancelReplay("replay-plan"));
  await expect(page.locator(".chat-replay-controls")).toHaveCount(0);
  await expect(page.locator(".input-layer__input")).toBeEnabled();
  await expect(page.locator(".dialog-layer")).toContainText("live dialogue");
});

test("drag-selects a range and keeps extending it while the pointer is at the scroll edge", async ({ page }) => {
  const history = await openMessagePicker(page);
  const body = history.locator(".chat-history-dialog__body");
  const start = history.locator('[data-history-entry-id="history-17"]');
  await start.scrollIntoViewIfNeeded();
  const from = (await start.boundingBox())!;
  const viewport = (await body.boundingBox())!;
  const scroll = await body.evaluate((element) => element.scrollTop);
  await page.mouse.move(from.x + 25, from.y + 24);
  await page.mouse.down();
  await page.mouse.move(from.x + 25, viewport.y + viewport.height - 7, { steps: 9 });
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(scroll + 160);
  await expect.poll(() => history.getByRole("checkbox", { checked: true }).count()).toBeGreaterThan(4);
  await page.mouse.up();
  await expect(start).toHaveAttribute("data-history-selected", "true");
  await expect(history.locator('[data-history-entry-id="history-19"]')).toHaveAttribute(
    "data-history-selected",
    "true",
  );
  await page.screenshot({ path: test.info().outputPath("replay-history-selection.png") });
});

test("copies and screenshots only the checked messages, and explains gaps before replay", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const history = await openMessagePicker(page);
  await history.getByRole("searchbox").fill("start mark");
  await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
  await history.getByRole("searchbox").fill("end mark");
  await history.getByRole("checkbox", { name: "选择第 22 条消息" }).click();
  await history.getByRole("button", { name: "复制", exact: true }).click();
  await expect(history.getByText("已复制所选消息")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replaceAll("\r\n", "\n")).toBe("Mio: start mark\n\nMio: end mark");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    history.getByRole("button", { name: "生成截图", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const png = await readFile((await download.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect(png.readUInt32BE(20)).toBe(368);
  const preview = page.getByRole("dialog", { name: "截图已生成" });
  await expect(preview.getByRole("img", { name: "截图已生成" })).toBeVisible();
  await expect(preview.locator("code")).toHaveText(download.suggestedFilename());
  await preview.getByRole("button", { name: "关闭" }).click();
  await history.getByRole("button", { name: "回放", exact: true }).click();
  await expect(history.getByText("第 18–22 条，共 5 条")).toBeVisible();
  await expect(history.getByText("回放和视频会包含首尾之间未勾选的消息。")).toBeVisible();
  await history.getByRole("button", { name: "返回多选", exact: true }).click();
  await expect(history.getByText("已选 2 条")).toBeVisible();
});
