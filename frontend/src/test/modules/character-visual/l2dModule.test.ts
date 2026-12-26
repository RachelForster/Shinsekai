import { describe, expect, it, vi } from "vitest";
import { neutralState } from "../../../modules/character-visual/adapters/l2d/state";
import type { SdkModel } from "../../../modules/character-visual/adapters/l2d/sdk";
import { runtime } from "../../fixtures/l2dRuntime";

describe("Live2D model lifecycle without licensed SDK assets", () => {
  it("adds speech head motion to the base pose without baking it into states or transitions", async () => {
    runtime.definition.Groups = [];
    vi.spyOn(runtime.modelData, "getParameterId").mockImplementation((index) => ({
      getString: () => ({ s: index === 1 ? "CustomMouth" : runtime.ids[index] }),
    }));
    const session = await runtime.start();
    const state = { ...neutralState(), parameters: { ParamAngleX: 10 } };
    await session.apply(state, "restore", new AbortController().signal);
    expect(session.capabilities.mouth).toBe(false);
    session.setSpeechLevel!(0.8);
    runtime.frame(100);
    const angles: number[] = [];
    for (let i = 1; i <= 120; i++) {
      runtime.frame(100 + i * (1000 / 60));
      angles.push(runtime.values[0]);
    }
    expect(angles.some((angle) => Math.abs(angle - 10) > 1.5)).toBe(true);
    expect(angles.every((angle) => Math.abs(angle - 10) < 12)).toBe(true);
    expect(session.readState()).toEqual(state);
    session.setSpeechLevel!(0);
    const settled: number[] = [];
    for (let i = 121; i <= 300; i++) {
      runtime.frame(100 + i * (1000 / 60));
      if (i > 240) settled.push(runtime.values[0]);
    }
    const maxFrameDelta = (series: number[]) =>
      Math.max(...series.slice(1).map((value, idx) => Math.abs(value - series[idx])));
    expect(settled.every((angle) => Math.abs(angle - 10) < 6)).toBe(true);
    expect(maxFrameDelta(angles)).toBeGreaterThan(maxFrameDelta(settled));
    await session.apply(
      { ...neutralState(), parameters: { ParamAngleX: 30 } },
      "restore",
      new AbortController().signal,
    );
    session.setSpeechLevel!(1);
    for (let i = 301; i <= 420; i++) {
      runtime.frame(100 + i * (1000 / 60));
      expect(runtime.values[0]).toBeLessThanOrEqual(30);
    }
  });

  it("keeps speech head motion out of edit mode and reduced-motion playback", async () => {
    const preference = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => preference),
    );
    const session = await runtime.start();
    const state = { ...neutralState(), parameters: { ParamAngleX: 12 } };
    await session.apply(state, "edit", new AbortController().signal);
    session.setSpeechLevel!(1);
    runtime.frame(100);
    runtime.frame(200);
    expect(runtime.values[0]).toBe(12);
    preference.matches = true;
    await session.apply(state, "restore", new AbortController().signal);
    for (let i = 0; i < 30; i++) runtime.frame(250 + i * 50);
    expect(runtime.values[0]).toBe(12);
  });

  it("yields head parameters to explicit motions until they finish", async () => {
    const originalFetch = runtime.fetchResource.getMockImplementation()!;
    runtime.fetchResource.mockImplementation((url: string) =>
      url.endsWith("motion3.json")
        ? runtime.response({ Curves: [{ Target: "Parameter", Id: runtime.ids[0] }] })
        : originalFetch(url),
    );
    runtime.model.motionFinished.mockReturnValue(false);
    const session = await runtime.start();
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    session.setSpeechLevel!(1);
    runtime.frame(100);
    for (let i = 1; i <= 30; i++) runtime.frame(100 + i * 50);
    expect(runtime.values[0]).toBe(0);
    runtime.model.motionFinished.mockReturnValue(true);
    runtime.frame(1650);
    expect(Math.abs(runtime.values[0])).toBeGreaterThan(0);
  });

  it("skips missing head parameters without inventing bindings", async () => {
    runtime.definition.FileReferences = { Moc: "model.moc3", Textures: [] };
    vi.spyOn(runtime.modelData, "getParameterId").mockImplementation((index) => ({
      getString: () => ({ s: index === 0 ? "CustomParameter" : runtime.ids[index] }),
    }));
    const session = await runtime.start();
    session.setSpeechLevel!(1);
    runtime.frame(100);
    runtime.frame(200);
    expect(runtime.values[0]).toBe(0);
    expect(runtime.reportError).not.toHaveBeenCalled();
  });

  it("loads declared resources, reports real bindings, resizes and draws", async () => {
    const session = await runtime.start();
    expect(session.capabilities).toEqual({ mouth: true, blink: true, motion: true, sampling: "none" });
    expect(session.controls.parameters).toHaveLength(4);
    expect(runtime.model.loadPhysics).toHaveBeenCalled();
    expect(runtime.model.loadPose).toHaveBeenCalled();
    expect(runtime.renderer.bindTexture).toHaveBeenCalledWith(0, expect.any(Object));
    expect(runtime.bitmap.close).toHaveBeenCalled();
    session.resize(600, 700);
    runtime.frame(100);
    expect(runtime.renderer.drawModel).toHaveBeenCalled();
    expect(runtime.matrix.multiplyByMatrix).toHaveBeenCalledWith(runtime.matrix);
    session.resize(0, 0);
    expect(runtime.host.querySelector("canvas")!.width).toBe(1);
    session.resize(100000, 100000);
    expect(runtime.host.querySelector("canvas")!.width).toBe(4096);
  });

  it("preserves model proportions when framed rendering exceeds the canvas limit", async () => {
    const session = await runtime.start();
    session.resize(3000, 6000);
    const canvas = runtime.host.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([2048, 4096]);
    runtime.frame(100);
    const [x, y] = runtime.matrix.scale.mock.calls.at(-1)!;
    expect(x).toBeCloseTo(1.425);
    expect(y).toBeCloseTo(0.7125);
  });

  it("keeps edit state independent of mouth, blink, motion and physics", async () => {
    const session = await runtime.start();
    const state = {
      parameters: { ParamAngleX: 7, ParamEyeLOpen: 0.25 },
      expressions: ["add.exp3.json", "multiply.exp3.json", "overwrite.exp3.json"],
      motion: "wave.motion3.json",
    };
    await session.apply(state, "edit", new AbortController().signal);
    session.setMouthOpen(1);
    runtime.frame(5000);
    expect(runtime.values).toEqual([12, 0, 0.25, 0.5]);
    expect(runtime.model.animate).not.toHaveBeenCalled();
    expect(runtime.model.physics).not.toHaveBeenCalled();
    expect(runtime.model.pose).toHaveBeenLastCalledWith(0);
    expect(runtime.model.loadMotion).not.toHaveBeenCalled();
    const copy = session.readState();
    copy.parameters.ParamAngleX = 30;
    expect(session.readState()).toEqual(state);
  });

  it("plays once, reuses a loaded motion and never replays on restore", async () => {
    const session = await runtime.start();
    const state = { ...neutralState(), motion: "wave.motion3.json" };
    await session.apply(state, "restore", new AbortController().signal);
    expect(runtime.model.play).not.toHaveBeenCalled();
    await session.apply(state, "play", new AbortController().signal);
    await session.apply(state, "play", new AbortController().signal);
    expect(runtime.model.loadMotion).toHaveBeenCalledOnce();
    expect(runtime.model.play).toHaveBeenCalledTimes(2);
    await session.apply(state, "restore", new AbortController().signal);
    expect(runtime.model.play).toHaveBeenCalledTimes(2);
  });

  it("smoothly switches saved poses in one canvas while readState keeps the target", async () => {
    const session = await runtime.start();
    const canvas = runtime.host.querySelector("canvas");
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    vi.mocked(performance.now).mockReturnValue(100);
    const next = { ...neutralState(), parameters: { ParamAngleX: 20 } };
    await session.apply(next, "play", new AbortController().signal);
    expect(session.readState()).toEqual(next);
    runtime.frame(100);
    expect(runtime.values[0]).toBe(0);
    runtime.frame(175);
    expect(runtime.values[0]).toBeCloseTo(3.125);
    runtime.frame(250);
    expect(runtime.values[0]).toBe(10);
    runtime.frame(400);
    expect(runtime.values[0]).toBe(20);
    expect(runtime.host.querySelector("canvas")).toBe(canvas);
    expect(runtime.model.loadModel).toHaveBeenCalledOnce();
    expect(runtime.model.release).not.toHaveBeenCalled();
  });

  it("blends expression operations and clears removed parameters without residue", async () => {
    const session = await runtime.start();
    await session.apply(
      { ...neutralState(), parameters: { ParamAngleX: 10 }, expressions: ["add.exp3.json", "multiply.exp3.json"] },
      "restore",
      new AbortController().signal,
    );
    runtime.frame(0);
    expect(runtime.values[0]).toBe(6);
    await session.apply(
      { ...neutralState(), expressions: ["overwrite.exp3.json"] },
      "play",
      new AbortController().signal,
    );
    runtime.frame(150);
    expect(runtime.values[0]).toBe(9);
    runtime.frame(300);
    expect(runtime.values[0]).toBe(12);
    vi.mocked(performance.now).mockReturnValue(300);
    await session.apply(neutralState(), "play", new AbortController().signal);
    runtime.frame(450);
    expect(runtime.values[0]).toBe(6);
    runtime.frame(600);
    expect(runtime.values).toEqual(runtime.defaults);
  });

  it("retargets rapid state changes without jumping to the interrupted destination", async () => {
    const session = await runtime.start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: 20 } }, "play", new AbortController().signal);
    runtime.frame(150);
    expect(runtime.values[0]).toBe(10);
    vi.mocked(performance.now).mockReturnValue(150);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: -20 } }, "play", new AbortController().signal);
    runtime.frame(150);
    expect(runtime.values[0]).toBe(10);
    runtime.frame(300);
    expect(runtime.values[0]).toBe(-5);
    runtime.frame(450);
    expect(runtime.values[0]).toBe(-20);
  });

  it.each(["restore", "edit"] as const)("applies %s immediately during a transition", async (mode) => {
    const session = await runtime.start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: 20 } }, "play", new AbortController().signal);
    runtime.frame(150);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: -10 } }, mode, new AbortController().signal);
    runtime.frame(150);
    expect(runtime.values[0]).toBe(-10);
    expect(runtime.model.play).not.toHaveBeenCalled();
  });

  it("preserves blink and part fading, and never bakes voice or physics into the transition", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const session = await runtime.start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    runtime.model.physics.mockImplementation(() => runtime.modelData.setParameterValueByIndex(0, 25));
    session.setMouthOpen(1);
    runtime.frame(3500);
    expect(runtime.values[0]).toBe(25);
    expect(runtime.values[1]).toBe(1);
    runtime.model.physics.mockImplementation(() => {});
    runtime.modelData.setPartOpacityByIndex = vi.fn();
    vi.mocked(performance.now).mockReturnValue(3500);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: 20 } }, "play", new AbortController().signal);
    expect(runtime.modelData.setPartOpacityByIndex).not.toHaveBeenCalled();
    session.setMouthOpen(0);
    runtime.frame(3500);
    expect(runtime.values[0]).toBe(0);
    expect(runtime.values[1]).toBe(0);
    runtime.frame(3600);
    expect(runtime.values[2]).toBe(0);
    session.setMouthOpen(0.8);
    runtime.frame(3650);
    expect(runtime.values[0]).toBe(10);
    expect(runtime.values[1]).toBe(0.8);
  });

  it("respects reduced motion for pose transitions", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    const session = await runtime.start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    runtime.frame(0);
    await session.apply({ ...neutralState(), parameters: { ParamAngleX: 20 } }, "play", new AbortController().signal);
    runtime.frame(0);
    expect(runtime.values[0]).toBe(20);
  });

  it("mixes blink with base eye openness and mouth with smile independently", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const session = await runtime.start();
    await session.apply(
      { ...neutralState(), parameters: { ParamEyeLOpen: 0.5 } },
      "restore",
      new AbortController().signal,
    );
    runtime.frame(0);
    session.setMouthOpen(2);
    runtime.frame(3500);
    runtime.frame(3600);
    expect(runtime.values).toEqual([0, 1, 0, 0.5]);
    runtime.frame(3650);
    expect(runtime.values[2]).toBe(0);
    runtime.frame(3800);
    expect(runtime.values[2]).toBe(0.5);
    session.setMouthOpen(NaN);
    runtime.frame(3900);
    expect(runtime.values[1]).toBe(0);
    session.setMouthOpen(-1);
    runtime.frame(4000);
    expect(runtime.values[1]).toBe(0);
    expect(session.readState().parameters).toEqual({ ParamEyeLOpen: 0.5 });
  });

  it("does not overlay blink on eyes controlled by an active motion", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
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

  it("rejects invalid state and honours a pre-cancelled apply", async () => {
    const session = await runtime.start();
    await expect(
      session.apply({ ...neutralState(), parameters: { unknown: 1 } }, "edit", new AbortController().signal),
    ).rejects.toThrow("out-of-range");
    const abort = new AbortController();
    abort.abort();
    await expect(session.apply(neutralState(), "play", abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(session.readState()).toEqual(neutralState());
  });

  it("does not let a late motion response overwrite a newer state", async () => {
    const session = await runtime.start();
    let resolve!: (buffer: ArrayBuffer) => void;
    runtime.fetchResource.mockResolvedValue({
      ok: true,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((done) => {
          resolve = done;
        }),
    });
    const late = session.apply(
      { ...neutralState(), motion: "wave.motion3.json" },
      "play",
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(resolve).toBeDefined());
    const newer = { ...neutralState(), parameters: { ParamAngleX: 10 } };
    await session.apply(newer, "restore", new AbortController().signal);
    resolve(runtime.json({}));
    await late;
    expect(session.readState()).toEqual(newer);
    expect(runtime.model.play).not.toHaveBeenCalled();
  });

  it("cancels in-flight motion application without mutating state", async () => {
    const session = await runtime.start();
    let resolve!: (buffer: ArrayBuffer) => void;
    runtime.fetchResource.mockResolvedValue({
      ok: true,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((done) => {
          resolve = done;
        }),
    });
    const abort = new AbortController();
    const applying = session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", abort.signal);
    await vi.waitFor(() => expect(resolve).toBeDefined());
    abort.abort();
    resolve(runtime.json({}));
    await expect(applying).rejects.toMatchObject({ name: "AbortError" });
    expect(session.readState()).toEqual(neutralState());
  });

  it("releases motion, texture, canvas and GPU once even with repeated disposal", async () => {
    const session = await runtime.start();
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    session.dispose();
    session.dispose();
    runtime.frame(0);
    session.resize(10, 10);
    session.setMouthOpen(1);
    expect(runtime.model.release).toHaveBeenCalledOnce();
    expect(runtime.motion.release).toHaveBeenCalledOnce();
    expect(runtime.gl.deleteTexture).toHaveBeenCalledOnce();
    expect(runtime.loseContext).toHaveBeenCalledOnce();
    expect(runtime.sdk.releaseContext).toHaveBeenCalledWith(runtime.gl, true);
    expect(runtime.host.querySelector("canvas")).toBeNull();
    expect(runtime.renderer.drawModel).not.toHaveBeenCalled();
  });

  it("keeps the shared shader manager alive until the final instance is disposed", async () => {
    const first = await runtime.start(),
      second = await runtime.start();
    first.dispose();
    expect(runtime.sdk.releaseContext).toHaveBeenLastCalledWith(runtime.gl, false);
    second.dispose();
    expect(runtime.sdk.releaseContext).toHaveBeenLastCalledWith(runtime.gl, true);
  });

  it("cleans up and reports context loss", async () => {
    await runtime.start();
    runtime.host.querySelector("canvas")!.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(runtime.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("context lost") }),
    );
    expect(runtime.host.querySelector("canvas")).toBeNull();
  });

  it.each([new Error("draw failed"), "draw failed"])("cleans up and reports frame errors", async (error) => {
    await runtime.start();
    runtime.renderer.drawModel.mockImplementationOnce(() => {
      throw error;
    });
    runtime.frame(100);
    expect(runtime.reportError).toHaveBeenCalledWith(expect.objectContaining({ message: "draw failed" }));
    expect(runtime.host.querySelector("canvas")).toBeNull();
  });

  it("rejects failed resource requests and releases the partial instance", async () => {
    runtime.fetchResource.mockResolvedValue({ ok: false, status: 403 });
    await expect(runtime.start()).rejects.toThrow("403");
    expect(runtime.model.release).toHaveBeenCalled();
  });

  it.each([
    { Id: "unknown", Value: 1 },
    { Id: runtime.ids[0], Value: null },
    { Id: runtime.ids[0], Value: 1, Blend: "invalid" },
  ])("rejects invalid expression parameters: %j", async (parameter) => {
    runtime.fetchResource.mockImplementation(async (url: string) =>
      runtime.response(url === "/entry" ? runtime.definition : { Parameters: [parameter] }),
    );
    await expect(runtime.start()).rejects.toThrow("Invalid expression");
    expect(runtime.model.release).toHaveBeenCalled();
  });

  it("closes decoded images even when texture allocation fails", async () => {
    runtime.gl.createTexture.mockReturnValueOnce(null as unknown as object);
    await expect(runtime.start()).rejects.toThrow("allocate");
    expect(runtime.bitmap.close).toHaveBeenCalled();
  });

  it("supports models without eye/mouth bindings or optional resources", async () => {
    runtime.definition = { FileReferences: { Moc: "runtime.model.moc3", Textures: [] } };
    vi.spyOn(runtime.modelData, "getParameterId").mockImplementation((index) => ({
      getString: () => ({ s: `CustomParam${index}` }),
    }));
    const session = await runtime.start();
    expect(session.capabilities).toEqual({ mouth: false, blink: false, motion: false, sampling: "none" });
    runtime.frame(0);
    expect(runtime.renderer.drawModel).toHaveBeenCalled();
  });

  it("rejects missing WebGL, invalid moc data and missing motion instances", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
    await expect(runtime.start()).rejects.toThrow("WebGL");
    runtime.model.getModel.mockReturnValueOnce(null as unknown as SdkModel);
    await expect(runtime.start()).rejects.toThrow("moc3");
    const session = await runtime.start();
    runtime.model.loadMotion.mockReturnValueOnce(null as unknown as typeof runtime.motion);
    await expect(
      session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal),
    ).rejects.toThrow("Invalid Live2D motion");
  });

  it("surfaces an unavailable SDK without allocating a canvas", async () => {
    runtime.loadSdk.mockRejectedValue(new Error("SDK unavailable"));
    await expect(runtime.start()).rejects.toThrow("SDK unavailable");
    expect(runtime.host.querySelector("canvas")).toBeNull();
  });
});
