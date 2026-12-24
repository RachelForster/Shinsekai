import { describe, expect, it } from "vitest";
import { suggestL2dDefaultStates } from "../../../modules/character-visual/adapters/l2d/defaultStates";
import { validateControls, type L2DControls } from "../../../modules/character-visual/adapters/l2d/state";

describe("Live2D parameter-only starter preset synthesis", () => {
  it("defers to backend metadata when expressions or motions already exist, or when parameters are empty", () => {
    const baseParams = [{ id: "ParamMouthForm", min: -1, max: 1, default: 0 }];
    expect(suggestL2dDefaultStates({ parameters: baseParams, expressions: ["smile.exp3.json"], motions: [] })).toEqual(
      [],
    );
    expect(
      suggestL2dDefaultStates({ parameters: baseParams, expressions: [], motions: ["wave.motion3.json"] }),
    ).toEqual([]);
    expect(suggestL2dDefaultStates({ parameters: [], expressions: [], motions: [] })).toEqual([]);
    expect(
      suggestL2dDefaultStates({
        parameters: [{ id: "ParamCustomOnly", min: 0, max: 1, default: 0 }],
        expressions: [],
        motions: [],
      }),
    ).toEqual([]);
  });

  it("synthesizes bounded Cubism emotion presets that pass validateControls", () => {
    const controls: L2DControls = {
      parameters: [
        { id: "ParamMouthForm", min: -0.5, max: 0.8, default: 0 },
        { id: "ParamEyeLSmile", min: 0, max: 1, default: 0 },
        { id: "ParamEyeRSmile", min: 0, max: 1, default: 0 },
        { id: "ParamBrowLY", min: -1, max: 1, default: 0 },
        { id: "ParamBrowRY", min: -1, max: 1, default: 0 },
        { id: "ParamBrowLAngle", min: -1, max: 1, default: 0 },
        { id: "ParamBrowRAngle", min: -1, max: 1, default: 0 },
        { id: "ParamEyeLOpen", min: 0, max: 1, default: 1 },
        { id: "ParamEyeROpen", min: 0, max: 1, default: 1 },
        { id: "ParamMouthOpenY", min: 0, max: 1, default: 0 },
        { id: "ParamCheek", min: 0, max: 1, default: 0 },
      ],
      expressions: [],
      motions: [],
    };
    const presets = suggestL2dDefaultStates(controls);
    expect(presets.map((item) => item.tagKey)).toEqual(["neutral", "happy", "angry", "sad", "surprised", "shy"]);
    expect(presets[0].state).toEqual({ parameters: {}, expressions: [], motion: "" });
    // ParamMouthForm is clamped to model max (0.8) instead of 1.0; ParamEyeLOpen (default=1, max=1) is omitted.
    expect(presets[1].state.parameters.ParamMouthForm).toBe(0.8);
    expect(presets[4].state.parameters.ParamEyeLOpen).toBeUndefined();
    expect(presets[4].state.parameters.ParamMouthOpenY).toBe(0.45);
    for (const preset of presets) {
      expect(() => validateControls(preset.state, controls)).not.toThrow();
    }
  });
});
