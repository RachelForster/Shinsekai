import { describe, expect, it, vi } from "vitest";
import type { SdkParameterIds } from "../../../modules/character-visual/adapters/l2d/sdk";
import { neutralState } from "../../../modules/character-visual/adapters/l2d/state";
import { runtime } from "../../fixtures/l2dRuntime";

describe("Live2D missing optional motion bindings", () => {
  it("yields automatic blinking to model-level EyeBlink curves until the motion finishes", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const original = runtime.fetchResource.getMockImplementation()!;
    runtime.fetchResource.mockImplementation((url) =>
      url.endsWith("motion3.json")
        ? runtime.response({ Curves: [{ Target: "Model", Id: "EyeBlink" }] })
        : original(url),
    );
    runtime.model.motionFinished.mockReturnValue(false);
    const session = await runtime.start();
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    runtime.frame(0);
    runtime.frame(3500);
    runtime.frame(3600);
    expect(runtime.values[2]).toBe(1);
    runtime.model.motionFinished.mockReturnValue(true);
    runtime.frame(3650);
    expect(runtime.values[2]).toBe(1);
    runtime.frame(7150);
    runtime.frame(7250);
    expect(runtime.values[2]).toBe(0);
  });
  it.each([
    { groups: undefined },
    { groups: [] },
    { groups: [{ Name: "EyeBlink", Target: "Parameter", Ids: [] }] },
    { groups: { Name: "EyeBlink" } },
    {
      groups: [
        null,
        { Name: "EyeBlink", Target: "Parameter" },
        { Name: "LipSync", Target: "Parameter", Ids: "ParamMouthOpenY" },
      ],
    },
  ])("plays motions without optional bindings and keeps drawing ($groups)", async ({ groups }) => {
    runtime.definition.Groups = groups;
    vi.spyOn(runtime.modelData, "getParameterId").mockImplementation((index) => ({
      getString: () => ({ s: index === 0 ? runtime.ids[index] : "CustomParam" + index }),
    }));
    const session = await runtime.start();
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    const [eyes, lips] = runtime.motion.setEffectIds.mock.calls[0];
    expect(eyes.getSize()).toBe(0);
    expect(lips.getSize()).toBe(0);
    expect(session.capabilities).toMatchObject({ blink: false, mouth: false });
    runtime.frame(100);
    runtime.frame(150);
    expect(runtime.model.play).toHaveBeenCalledOnce();
    expect(runtime.renderer.drawModel).toHaveBeenCalledTimes(2);
    expect(runtime.reportError).not.toHaveBeenCalled();
  });
});

describe("Live2D motion effect binding lifecycle", () => {
  const eye = { Name: "EyeBlink", Target: "Parameter", Ids: ["ParamEyeLOpen"] };
  const lip = { Name: "LipSync", Target: "Parameter", Ids: ["ParamMouthOpenY"] };
  const names = (list: SdkParameterIds) =>
    Array.from({ length: list.getSize() }, (_, index) => list.at(index).getString().s);
  const play = (session: Awaited<ReturnType<typeof runtime.start>>, motion = "wave.motion3.json") =>
    session.apply({ ...neutralState(), motion }, "play", new AbortController().signal);

  it.each([
    { groups: [lip, eye], eyes: eye.Ids, lips: lip.Ids },
    { groups: [eye], eyes: eye.Ids, lips: [] },
    { groups: [lip], eyes: [], lips: lip.Ids },
  ])("binds eyes $eyes and lips $lips once before playback", async ({ groups, eyes, lips }) => {
    runtime.definition.Groups = groups;
    const session = await runtime.start();
    await play(session);
    runtime.frame(100);
    await play(session);
    runtime.frame(200);
    const { setEffectIds } = runtime.motion;
    expect(setEffectIds).toHaveBeenCalledOnce();
    expect(setEffectIds.mock.invocationCallOrder[0]).toBeLessThan(runtime.model.play.mock.invocationCallOrder[0]);
    const [eyeIds, lipIds] = setEffectIds.mock.calls[0];
    expect(names(eyeIds)).toEqual(eyes);
    expect(names(lipIds)).toEqual(lips);
    expect(runtime.model.loadMotion).toHaveBeenCalledOnce();
    expect(runtime.model.play).toHaveBeenCalledTimes(2);
    expect(runtime.renderer.drawModel).toHaveBeenCalledTimes(2);
    expect(runtime.reportError).not.toHaveBeenCalled();
  });

  it("reproduces the first-frame failure when the SDK lists stay null", async () => {
    const motion = runtime.createMotion();
    motion.setEffectIds.mockImplementationOnce(() => {});
    runtime.model.loadMotion.mockReturnValueOnce(motion);
    const session = await runtime.start();
    await play(session);
    expect(runtime.reportError).not.toHaveBeenCalled();
    runtime.frame(100);
    expect(runtime.reportError).toHaveBeenCalledWith(expect.any(TypeError));
    expect(runtime.renderer.drawModel).not.toHaveBeenCalled();
    expect(motion.release).toHaveBeenCalledOnce();
  });

  it("applies blink once even with duplicate, invalid and missing IDs", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    runtime.definition.Groups = [eye, { ...eye, Ids: [null, 42, "unknown", ...eye.Ids] }, { ...lip, Ids: null }];
    const session = await runtime.start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    runtime.frame(3500);
    runtime.frame(3550);
    expect(runtime.values[2]).toBeCloseTo(0.5);
    await play(session);
    const [eyes, lips] = runtime.motion.setEffectIds.mock.calls[0];
    expect(names(eyes)).toEqual(eye.Ids);
    expect(names(lips)).toEqual([]);
  });

  it("shares lists across different motions without looking up any parameter twice", async () => {
    const lookup = vi.spyOn(runtime.modelData, "getParameterId");
    runtime.definition.FileReferences = {
      Moc: "model.moc3",
      Textures: [],
      Motions: { Idle: [{ File: "wave.motion3.json" }, { File: "nod.motion3.json" }] },
    };
    const session = await runtime.start();
    await play(session);
    await play(session, "nod.motion3.json");
    runtime.frame(100);
    await play(session);
    const [[wave], [nod], [again]] = runtime.model.play.mock.calls;
    expect(nod).not.toBe(wave);
    expect(again).toBe(wave);
    expect(wave.setEffectIds).toHaveBeenCalledOnce();
    expect(nod.setEffectIds).toHaveBeenCalledOnce();
    const [eyes, lips] = wave.setEffectIds.mock.calls[0];
    expect(nod.setEffectIds.mock.calls[0][0]).toBe(eyes);
    expect(nod.setEffectIds.mock.calls[0][1]).toBe(lips);
    expect(lookup).toHaveBeenCalledTimes(runtime.ids.length);
    expect(runtime.reportError).not.toHaveBeenCalled();
  });

  it("isolates simultaneous models and rebuilds bindings after disposal", async () => {
    const first = await runtime.start();
    const other = runtime.createModel({
      ...runtime.modelData,
      getParameterId: (index) => ({
        getString: () => ({ s: index === 2 ? "OtherEye" : runtime.ids[index] }),
      }),
    });
    vi.spyOn(runtime.sdk, "createModel").mockReturnValueOnce(other);
    runtime.definition.Groups = [{ ...eye, Ids: ["OtherEye"] }];
    const second = await runtime.start();
    await play(second);
    await play(first);
    const [firstEyes, firstLips] = runtime.motion.setEffectIds.mock.calls[0];
    const [otherEyes, otherLips] = other.play.mock.calls[0][0].setEffectIds.mock.calls[0];
    expect(names(firstEyes)).toEqual(eye.Ids);
    expect(names(firstLips)).toEqual(lip.Ids);
    expect(names(otherEyes)).toEqual(["OtherEye"]);
    expect(names(otherLips)).toEqual([]);
    first.dispose();
    runtime.frame(100);
    expect(runtime.renderer.drawModel).toHaveBeenCalledOnce();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    runtime.definition.Groups = [eye, lip];
    const reopened = await runtime.start();
    await play(reopened);
    const [newEyes, newLips] = runtime.model.play.mock.calls[1][0].setEffectIds.mock.calls[0];
    expect(newEyes.at(0)).not.toBe(firstEyes.at(0));
    expect(newLips.at(0)).not.toBe(firstLips.at(0));
    expect(names(newEyes)).toEqual(eye.Ids);
    expect(names(newLips)).toEqual(lip.Ids);
    expect(runtime.reportError).not.toHaveBeenCalled();
  });
});
