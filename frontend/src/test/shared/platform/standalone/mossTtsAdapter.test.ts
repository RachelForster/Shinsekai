import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../../shared/config/generatedConfigTypes";
import {
  buildStandaloneAdapterCatalog,
  resolveTtsAdapter,
} from "../../../../shared/platform/standalone/ai/adapters/registry";
import { mossTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/tts/mossTtsAdapter";
import type { StandaloneHttpRequest } from "../../../../shared/platform/standalone/ai/httpClient";

const AUDIO = new Uint8Array(128).fill(0x11);
const apiConfig = {} as ApiConfig;

function mockHttp(body: Uint8Array = AUDIO, ok = true) {
  return vi.fn(async (_req: StandaloneHttpRequest) => ({
    body,
    headers: {} as Record<string, string>,
    json: <T = unknown>() => ({}) as T,
    ok,
    status: ok ? 200 : 404,
    text: () => "",
  }));
}

describe("mossTtsAdapter", () => {
  it("is offered on the phone, and marked on a web page, which the service does not let in", () => {
    expect(resolveTtsAdapter("moss-tts", undefined, "mobile")?.id).toBe("moss-tts");
    const labelOn = (target: "mobile" | "toy") =>
      buildStandaloneAdapterCatalog(target).tts.find((item) => item.value === "moss-tts")?.label;
    expect(labelOn("toy")).toContain("[网页端需支持跨域]");
    expect(labelOn("mobile")).not.toContain("[网页端需支持跨域]");
  });

  it("sends a line with the character's voice and the name of the language", async () => {
    const http = mockHttp();

    const blob = await mossTtsAdapter.synthesize(
      { apiConfig, characterName: "Hoshina", text: " hello ", voiceLanguage: "ja" },
      {
        api_key: "moss-key",
        base_url: "https://api.moss.cn/v1/audio/speech/",
        character_voices: "Hoshina=voice-hoshina",
        response_format: "wav",
        voice: "voice-default",
      },
      http,
    );

    expect(blob?.type).toBe("audio/wav");
    expect(blob?.size).toBe(AUDIO.byteLength);
    const req = http.mock.calls[0][0];
    expect(req.url).toBe("https://api.moss.cn/v1/audio/speech");
    expect(req.headers?.Authorization).toBe("Bearer moss-key");
    expect(JSON.parse(String(req.body))).toEqual({
      input: "hello",
      language: "Japanese",
      model: "moss-tts-2.0-pro-preview",
      response_format: "wav",
      voice_id: "voice-hoshina",
    });
  });

  it.each([
    ["moss-tts-2.0-flash-preview", "zh_CN", "Chinese"],
    ["moss-tts-2.0-pro-preview", "yue", undefined],
    ["moss-tts-1.5-flash", "yue", "Cantonese"],
    ["moss-tts-1.0-pro", "ja", undefined],
    ["moss-tts-2.0-pro-preview", undefined, undefined],
  ])("names the language only where the model knows it (%s, %s)", async (model, voiceLanguage, language) => {
    const http = mockHttp();
    await mossTtsAdapter.synthesize(
      { apiConfig, characterName: "", text: "line", voiceLanguage },
      { api_key: "k", model },
      http,
    );
    expect(JSON.parse(String(http.mock.calls[0][0].body)).language).toBe(language);
  });

  it("gives no audio without a key, for a refused line, or for an answer that is too short", async () => {
    const line = { apiConfig, characterName: "", text: "line" };
    const unused = mockHttp();
    expect(await mossTtsAdapter.synthesize(line, {}, unused)).toBeNull();
    expect(unused).not.toHaveBeenCalled();
    expect(await mossTtsAdapter.synthesize(line, { api_key: "k" }, mockHttp(AUDIO, false))).toBeNull();
    expect(await mossTtsAdapter.synthesize(line, { api_key: "k" }, mockHttp(new Uint8Array(8)))).toBeNull();
  });
});
