import { describe, expect, it, vi } from "vitest";
import { createMotionEffects } from "../../../modules/character-visual/adapters/l2d/motionEffects";
import type { SdkParameterIds } from "../../../modules/character-visual/adapters/l2d/sdk";

describe("Cubism motion effect initialization", () => {
  const names = ["CustomEye", "CustomMouth", "Body"];
  const handles = names.map((name) => ({ getString: () => ({ s: name }) }));
  const model = new Map(names.map((name, index) => [name, handles[index]]));
  const effects = (eyes: string[], lips: string[]) =>
    createMotionEffects(
      [
        { Name: "EyeBlink", Target: "Parameter", Ids: eyes },
        { Name: "LipSync", Target: "Parameter", Ids: lips },
      ],
      model,
    );

  it.each([
    [[], []],
    [["CustomEye"], []],
    [[], ["CustomMouth"]],
    [["CustomEye"], ["CustomMouth"]],
  ])("always supplies both non-null lists for eyes %j and lips %j", (eyes, lips) => {
    let lists: SdkParameterIds[] | undefined;
    const motion = {
      release: vi.fn(),
      setEffectIds: (eye: SdkParameterIds, lip: SdkParameterIds) => {
        lists = [eye, lip];
      },
    };
    effects(eyes, lips).bind(motion);
    // These are the collection operations CubismMotion.doUpdateParameters uses.
    expect(lists!.map((list) => list.getSize())).toEqual([eyes.length, lips.length]);
    if (eyes.length) expect(lists![0].at(0)).toBe(handles[0]);
    if (lips.length) expect(lists![1].at(0)).toBe(handles[1]);
  });

  it("filters invalid bindings and deduplicates without assuming standard parameter IDs", () => {
    const setEffectIds = vi.fn();
    effects(["missing", "CustomEye", "CustomEye"], ["CustomMouth", "missing"]).bind({ release: vi.fn(), setEffectIds });
    const [eyes, lips] = setEffectIds.mock.calls[0] as SdkParameterIds[];
    expect(eyes.getSize()).toBe(1);
    expect(lips.getSize()).toBe(1);
    expect(eyes.at(0)).toBe(handles[0]);
    expect(lips.at(0)).toBe(handles[1]);
  });

  it("keeps group order and deduplicates each channel independently", () => {
    const bindings = createMotionEffects(
      [
        { Name: "EyeBlink", Target: "Parameter", Ids: ["Body", "CustomEye"] },
        { Name: "EyeBlink", Target: "Parameter", Ids: ["Body"] },
        { Name: "LipSync", Target: "Parameter", Ids: ["Body", "Body"] },
        { Name: "LipSync", Target: "Part", Ids: ["CustomMouth"] },
        { Name: "Unknown", Target: "Parameter", Ids: ["CustomMouth"] },
      ],
      model,
    );
    expect(bindings.eyes).toEqual(["Body", "CustomEye"]);
    expect(bindings.lips).toEqual(["Body"]);
  });
});
