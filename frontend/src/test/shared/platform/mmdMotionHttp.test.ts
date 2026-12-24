import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpPlatform } from "../../../shared/platform/httpPlatform";
import { sampleConfig } from "../../../shared/platform/sampleData";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MMD motion HTTP endpoints", () => {
  it("previews MMD motion as a task but saves only through the explicit endpoint", async () => {
    const character = sampleConfig.characters[0];
    const plan = { action: "nod" as const, intensity: 0.5, duration_frames: 60 };
    const preview = { plan, setting_digest: "a".repeat(64), vmd_base64: "AA==" };
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => Response.json({ id: "motion", status: "succeeded", result: preview }))
      .mockImplementationOnce(() => Response.json(character));
    vi.stubGlobal("fetch", fetchMock);
    const platform = createHttpPlatform("http://127.0.0.1:8787");
    const input = { name: "Alice", model_path: "model.pmx", prompt: "nod gently" };
    expect(await platform.characters.previewMmdMotion(input)).toEqual(preview);
    const save = { name: "Alice", model_path: "model.pmx", plan, state: {}, tag: "nod" };
    expect(await platform.characters.saveMmdMotion(save)).toEqual(character);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "http://127.0.0.1:8787/api/characters/model/mmd-motion/preview",
      "http://127.0.0.1:8787/api/characters/model/mmd-motion/save",
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(save);
  });
});
