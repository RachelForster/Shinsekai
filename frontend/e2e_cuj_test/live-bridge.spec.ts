import { expect, test, type Page } from "@playwright/test";

import type { AppConfig } from "../src/shared/platform/types";

/**
 * The app talking HTTP to a bridge, as it does when it is installed. A stand-in answers for the Python side,
 * so this covers what the app sends and what it makes of the answers, not what the real bridge does with them.
 * The port is not the real one, so an installed app on the same computer is left alone.
 */
const BRIDGE = "http://127.0.0.1:58787";

test.setTimeout(90_000);

interface Task {
  error: string;
  id: string;
  logs: string[];
  message: string;
  phase: string;
  progress: number;
  result: unknown;
  status: string;
}

/** `answer` takes the calls a test cares about; the stand-in knows the settings and nothing else. */
async function openOnBridge(page: Page, route: string, answer: (call: string, body: unknown) => unknown) {
  let config: AppConfig | undefined;
  await page.route("https://api.github.com/**", (handler) => handler.fulfill({ json: { stargazers_count: 12 } }));
  await page.route(`${BRIDGE}/api/**`, async (handler) => {
    const request = handler.request();
    const call = `${request.method()} ${new URL(request.url()).pathname}`;
    config ??= await page.evaluate(async () => {
      const samples = "/src/shared/platform/sampleData.ts";
      return (await import(/* @vite-ignore */ samples)).sampleConfig as AppConfig;
    });
    const body: unknown = request.postData() ? request.postDataJSON() : null;
    let json: unknown = answer(call, body);
    if (call === "GET /api/config") json = config;
    if (call === "GET /api/chat/runtime-status") json = { state: "idle" };
    if (call === "POST /api/config/api") json = config.api_config = body as AppConfig["api_config"];
    if (call === "POST /api/config/system") json = config.system_config = body as AppConfig["system_config"];
    await handler.fulfill(json === undefined ? { json: { error: "Not found" }, status: 404 } : { json });
  });
  await page.goto(`/?shinsekai_bridge=${encodeURIComponent(BRIDGE)}#${route}`);
}

test.describe("CUJ: the app on a bridge", () => {
  test("saved API settings are sent to the bridge and come from it after a reload", async ({ page }) => {
    const sent: Array<{ call: string; body: unknown }> = [];
    await openOnBridge(page, "/settings/api", (call, body) => {
      if (call.startsWith("POST /api/config/")) sent.push({ body, call });
    });
    const address = page.getByRole("textbox", { name: "LLM API 基础网址" });
    const key = page.getByRole("textbox", { name: "LLM API Key" });
    const model = page.getByRole("combobox", { name: /^模型 ID/ });
    await expect(address).toHaveValue("https://api.deepseek.com/v1", { timeout: 60_000 });
    await address.fill("https://llm.example.com/v1");
    await key.fill("made-up-key");
    await model.fill("made-up-model");
    await page.getByRole("radio", { name: /^关闭语音/ }).click();
    await page.getByRole("button", { exact: true, name: "保存" }).click();
    await expect(page.locator(".toast").getByText("API 设定已保存")).toBeVisible();
    expect(sent.find(({ call }) => call === "POST /api/config/api")?.body).toMatchObject({
      llm_api_key: { Deepseek: "made-up-key" },
      llm_base_url: "https://llm.example.com/v1",
      llm_model: { Deepseek: "made-up-model" },
      tts_provider: "none",
    });
    expect(sent.map(({ call }) => call)).toContain("POST /api/config/system");

    await page.reload();
    await expect(address).toHaveValue("https://llm.example.com/v1", { timeout: 60_000 });
    await expect(key).toHaveValue("made-up-key");
    await expect(model).toHaveValue("made-up-model");
    await expect(page.getByRole("radio", { name: /^关闭语音/ })).toBeChecked();
  });

  test("a task of the bridge is followed until it is done", async ({ page }) => {
    let asked: unknown;
    let task: Task = {
      error: "",
      id: "crop-1",
      logs: [],
      message: "排队中",
      phase: "queued",
      progress: 0,
      result: null,
      status: "queued",
    };
    await openOnBridge(page, "/settings/tools", (call, body) => {
      if (call === "POST /api/tools/sprites/crop") asked = body;
      if (call === "POST /api/tools/sprites/crop" || call === "GET /api/tasks/crop-1") return task;
    });
    const group = page.locator(".tool-group").filter({ has: page.getByRole("heading", { name: "批量裁剪立绘" }) });
    const crop = group.getByRole("button", { name: "确认裁剪" });
    const progress = page.locator(".task-progress");
    await group.getByRole("textbox", { name: "输入目录" }).fill("assets/sprites", { timeout: 60_000 });
    await group.getByRole("spinbutton", { name: "保留上半部分比例" }).fill("0.5");
    await crop.click();
    await expect(progress).toContainText("排队中");
    expect(asked).toMatchObject({ inputDir: "assets/sprites", ratio: 0.5 });

    task = { ...task, logs: ["sprite_001.png"], message: "正在裁剪", phase: "crop", progress: 0.4, status: "running" };
    await expect(progress).toContainText("40%");
    await expect(progress).toContainText("sprite_001.png");
    await expect(crop).toBeDisabled();

    const result = { message: "已裁剪到 assets/sprites/cropped", outputDir: "assets/sprites/cropped" };
    task = { ...task, message: result.message, phase: "completed", progress: 1, result, status: "succeeded" };
    await expect(page.locator(".tools-page__output")).toHaveValue(/assets\/sprites\/cropped/);
    await expect(progress).toContainText("100%");
    await expect(crop).toBeEnabled();
  });
});
