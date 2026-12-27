import { expect, test, type Page } from "@playwright/test";

import type { ShinsekaiPlatform } from "../src/shared/platform/types";
import { goToRoute, openControlledApp } from "./controlledApp";
import { collectPageErrors, expectNoPageErrors } from "./helpers";

declare global {
  interface Window {
    /** What the provider was asked for when the models were fetched, first to last. */
    CUJ_MODEL_REQUESTS: object[];
  }
}

type PreviewWindow = Window & { __SHINSEKAI_IPC__: ShinsekaiPlatform };

test.setTimeout(90_000);

async function openApiSettings(page: Page) {
  await openControlledApp(page, "/settings/api");
  await expect(page.getByRole("heading", { level: 1, name: "AI 服务设置" })).toBeVisible({ timeout: 60_000 });
}

/** One of the app's own lists: it shows the current choice and opens to the others. */
function list(page: Page, label: string) {
  return page
    .locator(".field-row")
    .filter({ has: page.getByText(label, { exact: true }) })
    .getByRole("combobox");
}

async function pick(page: Page, label: string, option: string) {
  await list(page, label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(list(page, label)).toHaveText(option);
}

function llm(page: Page) {
  const section = page.locator("#api-llm");
  return {
    address: section.getByRole("textbox", { name: "LLM API 基础网址" }),
    fetchModels: section.getByRole("button", { name: "获取可用模型" }),
    key: section.getByRole("textbox", { name: "LLM API Key" }),
    model: section.getByRole("combobox", { name: /^模型 ID/ }),
    models: section.getByRole("button", { name: "模型 ID" }),
  };
}

const toast = (page: Page, title: string) =>
  page.locator(".toast").filter({ has: page.getByText(title, { exact: true }) });

test.describe("CUJ: API configuration", () => {
  test("configures LLM, ASR, TTS, and saves settings", async ({ page }) => {
    const pageErrors = collectPageErrors(page);
    await openApiSettings(page);
    const { address, key, model } = llm(page);
    const asr = page.getByText("语音输入（ASR）", { exact: true });
    const noVoice = page.getByRole("radio", { name: /^关闭语音/ });

    await pick(page, "服务商", "ChatGPT");
    await address.fill("https://llm.example.com/v1");
    await key.fill("made-up-key");
    await model.fill("made-up-model");
    await page.keyboard.press("Escape");
    await asr.click();
    await pick(page, "识别引擎", "faster-whisper");
    await pick(page, "识别语言", "日本語");
    await noVoice.click();
    await expect(noVoice).toBeChecked();

    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(toast(page, "API 设定已保存")).toBeVisible();
    const stored = await page.evaluate(async () => {
      const { api_config, system_config } = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__.config.get();
      return { api: api_config, system: system_config };
    });
    expect(stored.api).toMatchObject({
      llm_api_key: { ChatGPT: "made-up-key" },
      llm_base_url: "https://llm.example.com/v1",
      llm_model: { ChatGPT: "made-up-model" },
      llm_provider: "ChatGPT",
      tts_provider: "none",
    });
    expect(stored.system).toMatchObject({ asr_language: "ja", asr_provider: "faster_whisper" });

    await goToRoute(page, "/settings/tools");
    await expect(page.getByRole("heading", { level: 1, name: "实用工具" })).toBeVisible();
    await goToRoute(page, "/settings/api");
    await expect(list(page, "服务商")).toHaveText("ChatGPT");
    await expect(address).toHaveValue("https://llm.example.com/v1");
    await expect(key).toHaveValue("made-up-key");
    await expect(model).toHaveValue("made-up-model");
    await expect(noVoice).toBeChecked();
    await asr.click();
    await expect(list(page, "识别引擎")).toHaveText("faster-whisper");
    await expect(list(page, "识别语言")).toHaveText("日本語");
    await expectNoPageErrors(pageErrors);
  });

  test("keeps custom model IDs selectable after provider changes", async ({ page }) => {
    await openApiSettings(page);
    const { model, models } = llm(page);

    await pick(page, "服务商", "Deepseek");
    await model.fill("deepseek-e2e-custom");
    await pick(page, "服务商", "ChatGPT");
    await model.fill("gpt-e2e-custom");
    await pick(page, "服务商", "Deepseek");

    await expect(model).toHaveValue("deepseek-e2e-custom");
    await models.click();
    await expect(page.getByRole("option", { name: "deepseek-e2e-custom" })).toBeVisible();
    await expect(page.getByRole("option", { name: "gpt-e2e-custom" })).toHaveCount(0);
  });

  test("downloads the recommended voice bundle and puts it into the form", async ({ page }) => {
    await openApiSettings(page);
    const path = page.getByRole("textbox", { name: "GPT-SoVITS 服务启动路径" });
    await expect(path).toHaveValue("");

    await page.getByRole("button", { name: "选择整合包" }).click();
    const dialog = page.getByRole("dialog", { name: "下载 TTS 整合包" });
    await expect(dialog.getByText("NVIDIA GeForce RTX 4070 / 12 GB")).toBeVisible();
    await expect(dialog.getByRole("combobox")).toHaveText("GPT-SoVITS v2pro");
    await dialog.getByRole("button", { name: "开始下载" }).click();

    await expect(toast(page, "TTS 整合包")).toContainText("TTS 整合包已就绪：data/tts_bundles/installed/gpt_sovits");
    await expect(dialog).toBeHidden();
    await expect(path).toHaveValue(/^data\/tts_bundles\/installed\/gpt_sovits/);
  });

  test("fetches the models of a provider with its key and lets one be chosen", async ({ page }) => {
    await openApiSettings(page);
    // The preview has no provider to reach; this one answers and notes what it was asked.
    await page.evaluate(() => {
      const { config } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      window.CUJ_MODEL_REQUESTS = [];
      config.fetchLlmModels = async (input) => {
        window.CUJ_MODEL_REQUESTS.push(input);
        return [
          { id: "made-up-small", tags: [] },
          { id: "made-up-large", tags: [] },
        ];
      };
    });
    const { fetchModels, key, model, models } = llm(page);

    await fetchModels.click();
    await expect(toast(page, "模型列表")).toContainText("API Key");
    expect(await page.evaluate(() => window.CUJ_MODEL_REQUESTS)).toEqual([]);

    await key.fill("made-up-key");
    await fetchModels.click();
    await expect(toast(page, "模型列表").last()).toContainText("已获取 2 个模型。");
    expect(await page.evaluate(() => window.CUJ_MODEL_REQUESTS.at(-1))).toEqual({
      apiKey: "made-up-key",
      baseUrl: "https://api.deepseek.com/v1",
      provider: "Deepseek",
    });
    await models.click();
    await page.getByRole("option", { name: "made-up-large" }).click();
    await expect(model).toHaveValue("made-up-large");
  });
});
