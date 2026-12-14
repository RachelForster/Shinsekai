import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../../shared/config/generatedConfigTypes";
import type { StandaloneHttpRequest } from "../../../../shared/platform/standalone/ai/httpClient";
import { resolveTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/registry";
import { doubaoTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/tts/doubaoTtsAdapter";

const AUDIO = new Uint8Array(128).fill(0x11);
const apiConfig = {} as ApiConfig;

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function mockHttp(body: Uint8Array, contentType: string, ok = true) {
  return vi.fn(async (_req: StandaloneHttpRequest) => ({
    body,
    headers: { "content-type": contentType } as Record<string, string>,
    json: <T = unknown>() => ({}) as T,
    ok,
    status: ok ? 200 : 401,
    text: () => "",
  }));
}

describe("doubaoTtsAdapter", () => {
  it("is registered and merges Volcengine V3 streaming chunks", async () => {
    expect(resolveTtsAdapter("doubao-tts")?.id).toBe("doubao-tts");
    const lines = [
      JSON.stringify({ code: 0, data: toBase64(AUDIO.slice(0, 40)) }),
      JSON.stringify({ code: 0, data: toBase64(AUDIO.slice(40)) }),
      JSON.stringify({ code: 20000000, message: "ok" }),
    ].join("\n");
    const http = mockHttp(new TextEncoder().encode(lines), "application/json");

    const blob = await doubaoTtsAdapter.synthesize(
      { apiConfig, characterName: "Hoshina", text: "hello", speed: 1.5 },
      { api_key: "volc-key", sample_rate: "48000" },
      http,
    );

    expect(blob?.size).toBe(AUDIO.byteLength);
    expect(blob?.type).toBe("audio/mpeg");
    const req = http.mock.calls[0][0];
    expect(req.url).toBe("https://openspeech.bytedance.com/api/v3/tts/unidirectional");
    expect(req.headers?.["X-Api-Key"]).toBe("volc-key");
    expect(req.headers?.["X-Api-Resource-Id"]).toBe("seed-tts-2.0");
    const payload = JSON.parse(String(req.body)) as {
      req_params: { audio_params: Record<string, unknown> };
    };
    expect(payload.req_params.audio_params).toEqual({ format: "mp3", sample_rate: 48000, speech_rate: 50 });
  });

  it("switches cloned speakers to seed-icl-2.0 on the V3 endpoint", async () => {
    const http = mockHttp(AUDIO, "audio/ogg");

    const blob = await doubaoTtsAdapter.synthesize(
      { apiConfig, characterName: "Hoshina", text: "hello" },
      { api_key: "k", voice: "S_custom01", response_format: "ogg_opus" },
      http,
    );

    expect(blob?.type).toBe("audio/ogg");
    const req = http.mock.calls[0][0];
    expect(req.url).toBe("https://openspeech.bytedance.com/api/v3/tts/unidirectional");
    expect(req.headers?.["X-Api-Key"]).toBe("k");
    expect(req.headers?.Authorization).toBeUndefined();
    expect(req.headers?.["X-Api-Resource-Id"]).toBe("seed-icl-2.0");
    expect(JSON.parse(String(req.body))).toMatchObject({ req_params: { speaker: "S_custom01" } });
  });

  it("never sends the Doubao (Ark) LLM key as the speech key", async () => {
    const http = mockHttp(AUDIO, "audio/mpeg");
    const withArkKey = { ...apiConfig, llm_api_key: { 豆包: "ark-llm-key", Doubao: "ark-llm-key" } };

    expect(
      await doubaoTtsAdapter.synthesize({ apiConfig: withArkKey, characterName: "", text: "hi" }, {}, http),
    ).toBeNull();
    expect(http).not.toHaveBeenCalled();
    expect(Object.keys(doubaoTtsAdapter.schema)).not.toContain("reuse_llm_key");
  });

  it("returns null without credentials or on HTTP failure", async () => {
    const http = mockHttp(AUDIO, "audio/mpeg", false);
    expect(await doubaoTtsAdapter.synthesize({ apiConfig, characterName: "", text: "hi" }, {}, http)).toBeNull();
    expect(http).not.toHaveBeenCalled();
    expect(
      await doubaoTtsAdapter.synthesize({ apiConfig, characterName: "", text: "hi" }, { api_key: "k" }, http),
    ).toBeNull();
  });
});
