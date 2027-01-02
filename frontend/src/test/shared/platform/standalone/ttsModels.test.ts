import { describe, expect, it, vi } from "vitest";

import type { StandaloneHttpRequest } from "../../../../shared/platform/standalone/ai/httpClient";
import { doubaoTtsAdapter } from "../../../../shared/platform/standalone/ai/adapters/tts/doubaoTtsAdapter";
import { fetchStandaloneTtsModels } from "../../../../shared/platform/standalone/ai/ttsModels";

const AUDIO_LINE = JSON.stringify({ code: 0, data: btoa(String.fromCharCode(...new Uint8Array(128).fill(7))) });

/** Answers with audio for the resource IDs in `usable`, with an auth error for the rest. */
function httpFor(usable: string[]) {
  return vi.fn(async (req: StandaloneHttpRequest) => {
    const ok = usable.includes(String(req.headers?.["X-Api-Resource-Id"]));
    return {
      body: ok ? new TextEncoder().encode(AUDIO_LINE) : new Uint8Array(),
      headers: { "content-type": "application/json" } as Record<string, string>,
      json: <T = unknown>() => ({}) as T,
      ok,
      status: ok ? 200 : 403,
      text: () => "",
    };
  });
}

describe("fetchStandaloneTtsModels", () => {
  it("keeps the known Doubao models that give audio, in the spec's order", async () => {
    const http = httpFor(["seed-icl-2.0", "seed-tts-1.0"]);

    const models = await fetchStandaloneTtsModels(
      { config: { api_key: "volc-key", voice: "S_voice" }, provider: "doubao" },
      http,
    );

    expect(models).toEqual([
      { id: "seed-icl-2.0", tags: [] },
      { id: "seed-tts-1.0", tags: [] },
    ]);
    const asked = http.mock.calls.map(([req]) => req.headers?.["X-Api-Resource-Id"]);
    // 3.0 is not asked: this runtime cannot call it.
    expect(asked.sort()).toEqual(["seed-icl-1.0", "seed-icl-2.0", "seed-tts-1.0", "seed-tts-2.0"]);
    const body = JSON.parse(String(http.mock.calls[0][0].body)) as { req_params: { speaker: string; text: string } };
    expect(body.req_params).toMatchObject({ speaker: "S_voice", text: "1" });
  });

  it("asks for the API key and refuses providers it cannot check", async () => {
    const http = httpFor([]);
    await expect(
      fetchStandaloneTtsModels({ config: { voice: "S_voice" }, provider: "doubao-tts" }, http),
    ).rejects.toThrow();
    await expect(
      fetchStandaloneTtsModels({ config: { api_key: "k" }, provider: "minimax-tts" }, http),
    ).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
  });

  it("counts a model that fails to answer as unusable", async () => {
    const http = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(
      fetchStandaloneTtsModels({ config: { api_key: "volc-key" }, provider: "doubao-tts" }, http),
    ).resolves.toEqual([]);
    await expect(doubaoTtsAdapter.probeModel?.("doubao-seed-tts-3.0", { api_key: "k" }, http)).resolves.toBe(false);
  });
});
