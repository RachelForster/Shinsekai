import { describe, expect, it } from "vitest";
import { neutralState } from "../../../modules/character-visual/adapters/l2d/state";
import { runtime } from "../../fixtures/l2dRuntime";

describe("Live2D missing optional motion bindings", () => {
  it("yields automatic blinking to model-level EyeBlink curves until the motion finishes", async () => {
    const original = runtime.fetchResource.getMockImplementation()!;
    runtime.fetchResource.mockImplementation((url) =>
      url.endsWith("motion3.json")
        ? runtime.response({ Curves: [{ Target: "Model", Id: "EyeBlink" }] })
        : original(url),
    );
    runtime.model.motionFinished.mockReturnValue(false);
    const session = await runtime.start();
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    runtime.frame(3000);
    runtime.frame(3100);
    expect(runtime.values[2]).toBe(1);
    runtime.model.motionFinished.mockReturnValue(true);
    runtime.frame(3150);
    expect(runtime.values[2]).toBe(0);
  });
  it.each([undefined, [], [{ Name: "EyeBlink", Target: "Parameter", Ids: [] }]])(
    "plays motions without optional bindings and keeps drawing (%j)",
    async (groups) => {
      runtime.definition.Groups = groups;
      const session = await runtime.start();
      await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
      const [eyes, lips] = runtime.motion.setEffectIds.mock.calls[0];
      expect(eyes.getSize()).toBe(0);
      expect(lips.getSize()).toBe(0);
      runtime.frame(100);
      runtime.frame(150);
      expect(runtime.model.play).toHaveBeenCalledOnce();
      expect(runtime.renderer.drawModel).toHaveBeenCalledTimes(2);
      expect(runtime.reportError).not.toHaveBeenCalled();
    },
  );
});
