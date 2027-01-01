import { describe, expect, it, vi } from "vitest";

import { sampleConfig } from "../../../../shared/platform/sampleData";
import { resolveTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/registry";
import type { StandaloneHttpRequest } from "../../../../shared/platform/standalone/ai/httpClient";

const input = {
  text: " 你好! ",
  characterName: "Alice",
  speed: 2,
  apiConfig: { ...sampleConfig.api_config, llm_api_key: { Deepseek: "test-key" } },
};
const adapter = resolveTtsAdapter("deepseek", {}, "mobile")!;

function mockHttp(valid = true) {
  const body = new Uint8Array(128);
  if (valid) body.set(new TextEncoder().encode("RIFF....WAVE"));
  return vi.fn(async (_req: StandaloneHttpRequest) => ({
    body,
    headers: {},
    json: <T = unknown>() => ({}) as T,
    ok: true,
    status: 200,
    text: () => "",
  }));
}

describe("DeepSeek speech", () => {
  it("uses the mapped voice and passes only supported fields", async () => {
    const http = mockHttp();
    const signal = new AbortController().signal;
    const audio = await adapter.synthesize(
      { ...input, signal },
      { character_voices: "alice=tide", filter_markdown: false },
      http,
    );
    expect(audio?.type).toBe("audio/wav");
    const request = http.mock.calls[0][0];
    expect(request.url).toBe("https://api.deepseek.com/v1/tools/tts");
    expect(request.headers?.Authorization).toBe("Bearer test-key");
    expect(request.signal).toBe(signal);
    expect(JSON.parse(String(request.body))).toEqual({
      text: "你好!",
      voice_id: "tide",
      format: "wav",
      filter_markdown: false,
    });
  });

  it("respects key opt-out, text limits and voice choices before sending", async () => {
    const http = mockHttp(false);
    await adapter.synthesize(input, { reuse_llm_key: false }, http);
    await adapter.synthesize(input, { voice: "unknown" }, http);
    await adapter.synthesize({ ...input, text: "汉".repeat(5001) }, {}, http);
    expect(http).not.toHaveBeenCalled();
    expect(await adapter.synthesize(input, { api_key: "tts-key" }, http)).toBeNull();
    const request = http.mock.calls[0][0];
    expect(request.headers?.Authorization).toBe("Bearer tts-key");
    expect(JSON.parse(String(request.body))).toMatchObject({ voice_id: "stella", filter_markdown: true });
  });
});
