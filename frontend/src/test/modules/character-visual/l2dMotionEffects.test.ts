import { describe, expect, it, vi } from "vitest";
import { bindMotionEffects } from "../../../modules/character-visual/adapters/l2d/motionEffects";
import type { SdkModel, SdkParameterIds } from "../../../modules/character-visual/adapters/l2d/sdk";

describe("Cubism motion effect initialization", () => {
  const names = ["CustomEye", "CustomMouth", "Body"];
  const handles = names.map((name) => ({ getString: () => ({ s: name }) }));
  const model = {
    getParameterCount: () => names.length,
    getParameterId: (index: number) => handles[index],
  } as SdkModel;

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
    bindMotionEffects(motion, model, eyes, lips);
    // These are the collection operations CubismMotion.doUpdateParameters uses.
    expect(lists!.map((list) => list.getSize())).toEqual([eyes.length, lips.length]);
    if (eyes.length) expect(lists![0].at(0)).toBe(handles[0]);
    if (lips.length) expect(lists![1].at(0)).toBe(handles[1]);
  });

  it("filters invalid bindings and deduplicates without assuming standard parameter IDs", () => {
    const setEffectIds = vi.fn();
    bindMotionEffects(
      { release: vi.fn(), setEffectIds },
      model,
      ["missing", "CustomEye", "CustomEye"],
      ["CustomMouth", "missing"],
    );
    const [eyes, lips] = setEffectIds.mock.calls[0] as SdkParameterIds[];
    expect(eyes.getSize()).toBe(1);
    expect(lips.getSize()).toBe(1);
    expect(eyes.at(0)).toBe(handles[0]);
    expect(lips.at(0)).toBe(handles[1]);
  });
});
