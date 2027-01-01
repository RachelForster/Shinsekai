import { describe, expect, it, vi } from "vitest";

import { sampleConfig } from "../../../../shared/platform/sampleData";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { migrateStandaloneTtsConfig } from "../../../../shared/platform/standalone/ai/adapters/tts/migration";
import { openaiSpeechTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/tts/openaiSpeechAdapter";
import { qwenTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/tts/qwenTtsAdapter";
import { setKvConfig } from "../../../../shared/platform/standalone/storage/indexedDbStore";

import {
  buildStandaloneAdapterCatalog,
  resolveTtsAdapter,
} from "../../../../shared/platform/standalone/ai/adapters/registry";
import { parseStandaloneDialogOutput } from "../../../../shared/platform/standalone/ai/dialogOutputParser";
import {
  ToyCloudCheckpointBridge,
  computeRateLimitBackoffMs,
  isToyRateLimitError,
} from "../../../../shared/platform/standalone/toy/toySdkBridge";

describe("dialogOutputParser, adapters & toySdkBridge", () => {
  it("parses JSON dialog blocks after stripping <think> and code fences", () => {
    const raw = `
<think>先想一下星奈要怎么回答……</think>
\`\`\`json
{
  "dialog": [
    { "character_name": "星奈", "speech": "星海风声很温柔呢。", "sprite": 2, "outfit": "礼服" },
    { "character_name": "NARR", "speech": "星奈仰起头望着穹顶。" },
    { "character_name": "STAT", "stats": [{ "label": "好感度", "value": 68, "max": 100, "icon": "heart" }] },
    { "character_name": "CHOICE", "options": ["坐下聊聊", "继续观星",] }
  ]
}
\`\`\`
`;
    const entries = parseStandaloneDialogOutput(raw, "星奈");
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({
      kind: "speech",
      characterName: "星奈",
      speech: "星海风声很温柔呢。",
      sprite: 2,
      outfit: "礼服",
      isNarration: false,
    });
    expect(entries[1]).toMatchObject({
      kind: "speech",
      isNarration: true,
      characterName: "NARR",
    });
    expect(entries[2]).toMatchObject({
      kind: "stat",
      stats: [{ label: "好感度", value: 68, max: 100, icon: "heart" }],
    });
    expect(entries[3]).toEqual({
      kind: "choice",
      options: ["坐下聊聊", "继续观星"],
    });
  });

  it("falls back to clean spoken segments when model outputs plain prose", () => {
    const entries = parseStandaloneDialogOutput("今晚的星星真美啊。\n\n我们去天台走走好吗？", "星奈");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ kind: "speech", characterName: "星奈", speech: "今晚的星星真美啊。" });
    expect(entries[1]).toMatchObject({ kind: "speech", characterName: "星奈", speech: "我们去天台走走好吗？" });
  });

  it("builds declarative adapter catalog distinguishing Toy browser CORS vs Mobile native HTTP", () => {
    const toyCatalog = buildStandaloneAdapterCatalog("toy");
    const mobileCatalog = buildStandaloneAdapterCatalog("mobile");

    expect(toyCatalog.tts.some((item) => item.value === "siliconflow-tts" && item.schema?.reuse_llm_key)).toBe(true);
    expect(toyCatalog.tts.some((item) => item.value === "openai-tts" && item.schema?.reuse_llm_key)).toBe(true);
    expect(toyCatalog.tts.some((item) => item.value === "minimax-tts")).toBe(true);
    expect(toyCatalog.tts.some((item) => item.value === "fish-audio-cloud")).toBe(true);
    expect(toyCatalog.tts.some((item) => item.value === "elevenlabs-tts")).toBe(true);
    expect(toyCatalog.tts.some((item) => item.value === "qwen-tts" && item.label.includes("[网页端需支持跨域]"))).toBe(
      true,
    );
    expect(
      mobileCatalog.tts.some((item) => item.value === "qwen-tts" && !item.label.includes("[网页端需支持跨域]")),
    ).toBe(true);
    const mobileTtsIds = mobileCatalog.tts.map((item) => item.value);
    expect(mobileTtsIds).toEqual([
      "none",
      "siliconflow-tts",
      "openai-tts",
      "deepseek-tts",
      "doubao-tts",
      "qwen-tts",
      "minimax-tts",
      "fish-audio-cloud",
      "elevenlabs-tts",
    ]);
    // MOSS refuses requests from a page, so it is offered only where a backend sends them.
    expect([...toyCatalog.tts, ...mobileCatalog.tts].some((item) => item.value === "moss-tts")).toBe(false);
    // Nor is it used when the settings already name it.
    for (const target of ["mobile", "toy", "web"] as const) {
      expect(resolveTtsAdapter("moss-tts", { "moss-tts": { api_key: "k" } }, target)).toBeNull();
    }
    expect(toyCatalog.tts.some((item) => item.value === "browser-speech")).toBe(true);
    expect(resolveTtsAdapter("openai-speech")?.id).toBe("siliconflow-tts");
    expect(resolveTtsAdapter("openai-speech", { "openai-speech": { base_url: "https://api.openai.com/v1" } })?.id).toBe(
      "openai-tts",
    );
    expect(resolveTtsAdapter("fish-audio-s2-pro")?.id).toBe("fish-audio-cloud");
    expect(resolveTtsAdapter("browser-speech", undefined, "mobile")).toBeNull();
    expect(resolveTtsAdapter("gpt-sovits-api", undefined, "mobile")).toBeNull();
    expect(resolveTtsAdapter("siliconflow-tts", undefined, "mobile")?.id).toBe("siliconflow-tts");

    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    try {
      expect(resolveTtsAdapter("browser-speech")).toBeNull();
      expect(resolveTtsAdapter("gpt-sovits-api")).toBeNull();
      expect(resolveTtsAdapter("siliconflow-tts")?.id).toBe("siliconflow-tts");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("detects Bilibili Toy 307044 rate-limit errors and applies exponential backoff", () => {
    expect(isToyRateLimitError({ code: 307044 })).toBe(true);
    expect(isToyRateLimitError(new Error("failed with 307044 rate limit"))).toBe(true);
    expect(isToyRateLimitError(new Error("other error"))).toBe(false);

    const bridge = new ToyCloudCheckpointBridge();
    expect(computeRateLimitBackoffMs(0)).toBe(5_000);
    expect(computeRateLimitBackoffMs(1)).toBe(10_000);
    expect(computeRateLimitBackoffMs(2)).toBe(20_000);

    const wait1 = bridge.recordRateLimitFailure(1_000_000);
    expect(wait1).toBe(5_000);
    expect(bridge.getBackoffState().blockedUntilMs).toBe(1_005_000);
  });

  it("migrates legacy openai-speech credentials over empty defaults and preserves explicit keys", async () => {
    const migrated = migrateStandaloneTtsConfig({
      ...sampleConfig.api_config,
      tts_extra_configs: {
        "openai-speech": {
          api_key: "sk-legacy-sf",
          base_api_url: "https://custom.siliconflow.cn/v1",
          default_voice_id: "anna",
        },
        "siliconflow-tts": {
          api_key: "",
          base_url: "https://api.siliconflow.cn/v1",
          reuse_llm_key: true,
          voice: "FunAudioLLM/CosyVoice2-0.5B:claire",
        },
      },
      tts_provider: "openai-speech",
    });
    expect(migrated.tts_provider).toBe("siliconflow-tts");
    expect(migrated.tts_extra_configs?.["siliconflow-tts"]).toMatchObject({
      api_key: "sk-legacy-sf",
      base_url: "https://custom.siliconflow.cn/v1",
      voice: "anna",
    });

    const explicitKept = migrateStandaloneTtsConfig({
      ...sampleConfig.api_config,
      tts_extra_configs: {
        "openai-speech": { api_key: "sk-old", voice: "old-voice" },
        "siliconflow-tts": { api_key: "sk-new", voice: "new-voice" },
      },
      tts_provider: "openai-speech",
    });
    expect(explicitKept.tts_extra_configs?.["siliconflow-tts"]?.api_key).toBe("sk-new");

    await setKvConfig("app_config", {
      ...sampleConfig,
      api_config: {
        ...sampleConfig.api_config,
        tts_extra_configs: {
          "openai-speech": {
            api_key: "sk-persisted-legacy",
            base_url: "https://api.siliconflow.cn/v1",
            voice: "alex",
          },
        },
        tts_provider: "openai-speech",
      },
    });
    const platform = createStandalonePlatform({ target: "mobile" });
    const loaded = await platform.config.get();
    expect(loaded.api_config.tts_provider).toBe("siliconflow-tts");
    expect(loaded.api_config.tts_extra_configs?.["siliconflow-tts"]).toMatchObject({
      api_key: "sk-persisted-legacy",
      voice: "alex",
    });
  });

  it("checks DashScope hostname strictly and allows keyless loopback openai-tts", async () => {
    const qwenUrls: string[] = [];
    const wavHeader = new Uint8Array(128);
    const jsonPayload = { output: { audio: { data: btoa("A".repeat(80)) } } };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      qwenUrls.push(url);
      return new Response(JSON.stringify(jsonPayload), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    });
    const mockHttp = vi.fn(async (req: { url: string; headers?: Record<string, string> }) => ({
      body: wavHeader,
      headers: { "content-type": "audio/wav" } as Record<string, string>,
      json: <T = unknown>() => ({}) as T,
      ok: true,
      status: 200,
      text: () => "",
    }));

    try {
      await qwenTtsAdapter.synthesize(
        { apiConfig: sampleConfig.api_config, characterName: "Hoshina", text: "hello" },
        { api_key: "sk-qwen", base_url: "https://evil.example/tts?host=dashscope.aliyuncs.com" },
        mockHttp,
      );
      expect(qwenUrls[0]).toBe("https://evil.example/tts?host=dashscope.aliyuncs.com");

      await qwenTtsAdapter.synthesize(
        { apiConfig: sampleConfig.api_config, characterName: "Hoshina", text: "hello" },
        { api_key: "sk-qwen", base_url: "https://dashscope.aliyuncs.com" },
        mockHttp,
      );
      expect(qwenUrls[1]).toBe("https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation");
    } finally {
      fetchSpy.mockRestore();
    }

    const loopbackBlob = await openaiSpeechTtsAdapter.synthesize(
      { apiConfig: sampleConfig.api_config, characterName: "Hoshina", text: "hello local" },
      { api_key: "", base_url: "http://127.0.0.1:8880/v1", reuse_llm_key: false },
      mockHttp,
    );
    expect(loopbackBlob).not.toBeNull();
    const lastCall = mockHttp.mock.calls.at(-1)?.[0];
    expect(lastCall?.url).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect(lastCall?.headers?.Authorization).toBeUndefined();
  });
});
