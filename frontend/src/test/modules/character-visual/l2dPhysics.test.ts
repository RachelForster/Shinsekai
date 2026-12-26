import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "../../../modules/character-visual/adapters/l2d/module";
import {
  buildL2DPhysicsRouting,
  mapParameterValue,
  parseL2DPhysicsRouting,
  planAuthoredPhysics,
} from "../../../modules/character-visual/adapters/l2d/physics";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import type { CubismSdk, SdkModel, SdkMotion } from "../../../modules/character-visual/adapters/l2d/sdk";
import type { L2DControls, L2DState } from "../../../modules/character-visual/adapters/l2d/state";
import { neutralState } from "../../../modules/character-visual/adapters/l2d/state";

const loadSdk = vi.hoisted(() => vi.fn());
vi.mock("../../../modules/character-visual/adapters/l2d/sdk", () => ({ loadSdk }));

const specs = [
  { id: "AngleX", min: -30, max: 30, default: 0 },
  { id: "AngleY", min: -30, max: 30, default: 0 },
  { id: "AngleZ", min: -30, max: 30, default: 0 },
  { id: "ParamAngleX", min: -30, max: 30, default: 0 },
  { id: "ParamAngleY", min: -30, max: 30, default: 0 },
  { id: "ParamAngleZ", min: -30, max: 30, default: 0 },
  { id: "PositionX", min: -30, max: 30, default: 0 },
  { id: "PositionY", min: -30, max: 30, default: 0 },
  { id: "PositionZ", min: -30, max: 30, default: 0 },
  { id: "LeanInput", min: -30, max: 30, default: 0 },
  { id: "ParamBodyAngleX", min: -30, max: 30, default: 0 },
  { id: "ParamBodyAngleY", min: -30, max: 30, default: 0 },
  { id: "ParamBodyAngleZ", min: -30, max: 30, default: 0 },
  { id: "ParamBreath", min: 0, max: 1, default: 0 },
  { id: "ParamEyeBallX", min: -1, max: 1, default: 0 },
  { id: "ParamEyeBallY", min: -1, max: 1, default: 0 },
  { id: "ParamEyeLOpen", min: 0, max: 1, default: 1 },
  { id: "ParamEyeROpen", min: 0, max: 1, default: 1 },
  { id: "MouthOpenIn", min: 0, max: 1, default: 0 },
  { id: "ParamMouthOpenY", min: 0, max: 1, default: 0 },
  { id: "ParamMouthForm", min: -1, max: 1, default: 0 },
  { id: "ParamBrowLY", min: -1, max: 1, default: 0 },
  { id: "ParamBrowRY", min: -1, max: 1, default: 0 },
  { id: "ParamBrowLAngleSmoothing", min: -1, max: 1, default: 0 },
  { id: "ParamBrowRAngleSmoothing", min: -1, max: 1, default: 0 },
  { id: "ParamBrowLAngle", min: -1, max: 1, default: 0 },
  { id: "ParamBrowRAngle", min: -1, max: 1, default: 0 },
  { id: "ParamBrowLForm", min: -1, max: 1, default: 0 },
];

const controls: L2DControls = { parameters: specs, expressions: [], motions: [] };
const indexes = new Map(specs.map((item, i) => [item.id, i]));
const indexOf = (id: string) => indexes.get(id)!;

const inNode = (id: string, weight = 100, type = "Angle", reflect = false) => ({
  Source: { Target: "Parameter", Id: id },
  Weight: weight,
  Type: type,
  Reflect: reflect,
});

const outNode = (id: string, scale = 1, weight = 100, type = "Angle", vertexIndex = 1, reflect = false) => ({
  Destination: { Target: "Parameter", Id: id },
  VertexIndex: vertexIndex,
  Scale: scale,
  Weight: weight,
  Type: type,
  Reflect: reflect,
});

function anglePassthrough(
  sourceId: string,
  destId: string,
  options?: { reflectIn?: boolean; reflectOut?: boolean; scale?: number },
) {
  return {
    Input: [inNode(sourceId, 100, "Angle", options?.reflectIn ?? false)],
    Output: [outNode(destId, options?.scale ?? 28, 100, "Angle", 1, options?.reflectOut ?? false)],
    Vertices: [{ Position: { X: 0, Y: 0 } }, { Position: { X: 0, Y: 10 } }],
  };
}

const vtsPhysicsDocument = {
  Version: 3,
  PhysicsSettings: [
    anglePassthrough("AngleX", "ParamAngleX"),
    anglePassthrough("AngleY", "ParamAngleY"),
    anglePassthrough("AngleZ", "ParamAngleZ"),
    anglePassthrough("PositionX", "ParamBodyAngleX", { scale: 30 }),
    // Multi-input body Y (dominant LeanInput + PositionY + tiny ParamBreath) and body Z (PositionZ Angle + PositionX inertia X).
    {
      Input: [
        inNode("PositionY", 30, "Angle"),
        inNode("ParamBreath", 2, "Angle", true),
        inNode("LeanInput", 68, "Angle"),
      ],
      Output: [outNode("ParamBodyAngleY", 35)],
      Vertices: [{}, {}],
    },
    {
      Input: [inNode("PositionZ", 70, "Angle", true), inNode("PositionX", 10, "X")],
      Output: [outNode("ParamBodyAngleZ", 30)],
      Vertices: [{}, {}],
    },
    anglePassthrough("MouthOpenIn", "ParamMouthOpenY", { scale: 1 }),
    // Mirrors real VTS rig pattern: ParamBrowRY -> ParamBrowRAngleSmoothing -> ParamBrowRAngle
    {
      Input: [inNode("ParamBrowRY", 100), inNode("ParamMouthForm", 0)],
      Output: [outNode("ParamBrowRAngleSmoothing")],
      Vertices: [{}, {}],
    },
    anglePassthrough("ParamBrowRAngleSmoothing", "ParamBrowRAngle", { scale: 1 }),
    // Multi-input brow smoothing: ParamBrowLY + ParamMouthForm -> ParamBrowLAngleSmoothing -> ParamBrowLAngle
    {
      Input: [inNode("ParamBrowLY", 50), inNode("ParamMouthForm", 50)],
      Output: [outNode("ParamBrowLAngleSmoothing")],
      Vertices: [{}, {}],
    },
    anglePassthrough("ParamBrowLAngleSmoothing", "ParamBrowLAngle", { scale: 1 }),
    // Partial-weight (50%) brow blend: must NOT be treated as a full overwrite.
    { Input: [inNode("ParamBrowLY", 100)], Output: [outNode("ParamBrowLForm", 1, 50)], Vertices: [{}, {}] },
  ],
};

describe("Live2D physics3.json routing parser", () => {
  it("resolves single-input proxy drivers and rejects cross-channel semantic hijacking or multi-input blends", () => {
    const routing = buildL2DPhysicsRouting(vtsPhysicsDocument, controls, indexes);
    expect(routing.resolveDriver("ParamAngleX")).toMatchObject({ id: "AngleX", index: indexOf("AngleX"), sign: 1 });
    expect(routing.resolveDriver("ParamAngleY")).toMatchObject({ id: "AngleY", index: indexOf("AngleY"), sign: 1 });
    expect(routing.resolveDriver("ParamAngleZ")).toMatchObject({ id: "AngleZ", index: indexOf("AngleZ"), sign: 1 });
    expect(routing.resolveDriver("ParamBodyAngleX")).toMatchObject({ id: "PositionX", sign: 1 });
    expect(routing.resolveDriver("ParamBodyAngleY")).toBeUndefined();
    expect(routing.resolveDriver("ParamBodyAngleZ")).toBeUndefined();
    expect(routing.resolveAmbientDriver!("ParamBodyAngleY")).toMatchObject({ id: "LeanInput", sign: 1 });
    expect(routing.resolveAmbientDriver!("ParamBodyAngleZ")).toMatchObject({ id: "PositionZ", sign: -1 });
    expect(routing.resolveDriver("ParamMouthOpenY")).toMatchObject({ id: "MouthOpenIn", sign: 1 });

    // Must NOT hijack ParamBrowRY for ParamBrowRAngle, and must NOT route multi-input ParamBrowLAngle.
    expect(routing.resolveDriver("ParamBrowRAngle")).toBeUndefined();
    expect(routing.resolveDriver("ParamBrowLAngle")).toBeUndefined();
    expect(routing.resolveAmbientDriver!("ParamBrowRAngle")).toBeUndefined();
    expect(routing.resolveAmbientDriver!("ParamBrowLAngle")).toBeUndefined();
    expect(routing.overwrittenOutputs.has("ParamBrowRAngle")).toBe(true);
    expect(routing.overwrittenOutputs.has("ParamBrowLAngle")).toBe(true);
    expect(routing.overwrittenOutputs.has("ParamBreath")).toBe(false);
  });

  it("handles transitive chains, reflection/scale signs, Angle->X outputs, cycles, and malformed input safely", () => {
    const customSpecs = [
      { id: "RawX", min: -1, max: 1, default: 0 },
      { id: "SmoothX", min: -30, max: 30, default: 0 },
      { id: "ParamAngleX", min: -30, max: 30, default: 0 },
      { id: "ProxyY", min: -30, max: 30, default: 0 },
      { id: "ParamAngleY", min: -30, max: 30, default: 0 },
      { id: "CycleA", min: -1, max: 1, default: 0 },
      { id: "CycleB", min: -1, max: 1, default: 0 },
      { id: "JiggleIn", min: -1, max: 1, default: 0 },
      { id: "JiggleOut", min: -1, max: 1, default: 0 },
      { id: "PartialWeightOut", min: -1, max: 1, default: 0 },
      { id: "NearFullWeightOut", min: -1, max: 1, default: 0 },
    ];
    const customControls: L2DControls = { parameters: customSpecs, expressions: [], motions: [] };
    const customIndexes = new Map(customSpecs.map((item, i) => [item.id, i]));

    const routing = buildL2DPhysicsRouting(
      {
        PhysicsSettings: [
          // 2-stage chain with reflection on stage 1 and negative scale on stage 2 -> net sign +1
          anglePassthrough("RawX", "SmoothX", { reflectIn: true }),
          anglePassthrough("SmoothX", "ParamAngleX", { scale: -28 }),
          // Angle -> X steady pass-through with no reflect -> sign -1
          { Input: [inNode("ProxyY")], Output: [outNode("ParamAngleY", 10, 100, "X", 2)], Vertices: [{}, {}, {}] },
          // Cycle: CycleA <-> CycleB
          anglePassthrough("CycleB", "CycleA", { scale: 1 }),
          anglePassthrough("CycleA", "CycleB", { scale: 1 }),
          // Velocity jiggle input (Type: "X") is NOT a steady pass-through
          { Input: [inNode("JiggleIn", 100, "X")], Output: [outNode("JiggleOut")], Vertices: [{}, {}] },
          // Partial blend weights (< 100, e.g. 50% or 99%) must not be classified as full overwrites
          { Input: [inNode("JiggleIn")], Output: [outNode("PartialWeightOut", 1, 50)], Vertices: [{}, {}] },
          { Input: [inNode("JiggleIn")], Output: [outNode("NearFullWeightOut", 1, 99)], Vertices: [{}, {}] },
        ],
      },
      customControls,
      customIndexes,
    );

    expect(routing.resolveDriver("ParamAngleX")).toMatchObject({ id: "RawX", sign: 1 });
    expect(routing.resolveDriver("ParamAngleY")).toMatchObject({ id: "ProxyY", sign: -1 });
    expect(routing.resolveDriver("CycleA")).toBeUndefined();
    expect(routing.resolveDriver("CycleB")).toBeUndefined();
    expect(routing.resolveDriver("JiggleOut")).toBeUndefined();
    expect(routing.overwrittenOutputs.has("JiggleOut")).toBe(true);
    expect(routing.overwrittenOutputs.has("PartialWeightOut")).toBe(false);
    expect(routing.overwrittenOutputs.has("NearFullWeightOut")).toBe(false);
    expect(routing.resolveDriver("PartialWeightOut")).toBeUndefined();
    expect(routing.resolveDriver("NearFullWeightOut")).toBeUndefined();

    const invalid = parseL2DPhysicsRouting(
      new TextEncoder().encode("{not-json").buffer as ArrayBuffer,
      customControls,
      customIndexes,
    );
    expect(invalid.overwrittenOutputs.size).toBe(0);
    expect(invalid.resolveDriver("ParamAngleX")).toBeUndefined();
  });

  it("maps parameter values across different ranges and signs accurately", () => {
    const wide = { id: "ParamAngleX", min: -30, max: 30, default: 0 };
    const unit = { id: "RawX", min: -1, max: 1, default: 0 };
    expect(mapParameterValue(15, wide, unit, 1)).toBeCloseTo(0.5);
    expect(mapParameterValue(15, wide, unit, -1)).toBeCloseTo(-0.5);
    expect(mapParameterValue(0, wide, unit, -1)).toBe(0);
    expect(mapParameterValue(100, wide, unit, 1)).toBe(1);
  });

  it("plans authored routing cleanly when drivers are shared, co-authored, or releasing", () => {
    const sharedSpecs = [
      { id: "SharedIn", min: -1, max: 1, default: 0 },
      { id: "OutA", min: -1, max: 1, default: 0 },
      { id: "OutB", min: -1, max: 1, default: 0 },
    ];
    const sharedControls: L2DControls = { parameters: sharedSpecs, expressions: [], motions: [] };
    const sharedIndexes = new Map(sharedSpecs.map((item, i) => [item.id, i]));
    const routing = buildL2DPhysicsRouting(
      {
        PhysicsSettings: [
          { Input: [inNode("SharedIn")], Output: [outNode("OutA"), outNode("OutB")], Vertices: [{}, {}] },
        ],
      },
      sharedControls,
      sharedIndexes,
    );

    // Single authored output routes to SharedIn.
    const single = planAuthoredPhysics(routing, sharedControls, sharedIndexes, new Set(["OutA"]), new Set(), new Set());
    expect(single.routedToDriver.map((item) => item.driver.id)).toEqual(["SharedIn"]);
    expect(single.preserveAfterPhysics).toEqual([]);

    // Conflicting authored outputs sharing one proxy preserve both post-physics instead of fighting.
    const conflict = planAuthoredPhysics(
      routing,
      sharedControls,
      sharedIndexes,
      new Set(["OutA", "OutB"]),
      new Set(),
      new Set(),
    );
    expect(conflict.routedToDriver).toEqual([]);
    expect(conflict.preserveAfterPhysics).toEqual([1, 2]);

    // Releasing OutA when SharedIn is newly authored yields to SharedIn.
    const handoff = planAuthoredPhysics(
      routing,
      sharedControls,
      sharedIndexes,
      new Set(["SharedIn"]),
      new Set(["OutA"]),
      new Set(),
    );
    expect(handoff.routedToDriver).toEqual([]);
    expect(handoff.preserveAfterPhysics).toEqual([]);
  });
});

describe("Live2D physics-smoothed rig integration", () => {
  let values: number[];
  let frame: FrameRequestCallback;
  let host: HTMLDivElement;
  let motionCurves: Array<{ Target: string; Id: string }>;
  const sessions: AvatarSession<L2DState, L2DControls>[] = [];
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer;
  const response = (value: unknown) => ({ ok: true, arrayBuffer: async () => json(value) });
  const fetchResource = vi.fn();
  const bitmap = { close: vi.fn() };
  const loseContext = vi.fn();
  const gl = {
    createTexture: vi.fn(() => ({})),
    deleteTexture: vi.fn(),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    viewport: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    getExtension: vi.fn(() => ({ loseContext })),
  };
  const matrix = { scale: vi.fn(), multiplyByMatrix: vi.fn() };
  const renderer = {
    startUp: vi.fn(),
    setIsPremultipliedAlpha: vi.fn(),
    useHighPrecisionMask: vi.fn(),
    bindTexture: vi.fn(),
    setMvpMatrix: vi.fn(),
    setRenderState: vi.fn(),
    drawModel: vi.fn(),
  };
  const modelData: SdkModel = {
    getParameterCount: () => specs.length,
    getParameterId: (index) => ({ getString: () => ({ s: specs[index].id }) }),
    getParameterMinimumValue: (index) => specs[index].min,
    getParameterMaximumValue: (index) => specs[index].max,
    getParameterDefaultValue: (index) => specs[index].default,
    getParameterValueByIndex: (index) => values[index],
    setParameterValueByIndex: (index, value) => {
      values[index] = value;
    },
    getPartCount: () => 1,
    getPartOpacityByIndex: () => 1,
    setPartOpacityByIndex: vi.fn(),
    getDrawableCount: () => 0,
    getDrawableMaskCounts: () => [],
    getDrawableMasks: () => [],
    getCanvasWidth: () => 2,
    getCanvasHeight: () => 3,
    update: vi.fn(),
  };
  const motion = { release: vi.fn(), setEffectIds: vi.fn<SdkMotion["setEffectIds"]>() };
  const model = {
    loadModel: vi.fn(),
    loadMotion: vi.fn(() => motion),
    loadPhysics: vi.fn(),
    loadPose: vi.fn(),
    getModel: vi.fn(() => modelData),
    getModelMatrix: () => matrix,
    createRenderer: vi.fn(),
    getRenderer: () => renderer,
    resetMotion: vi.fn(),
    play: vi.fn(),
    motionFinished: vi.fn(() => true),
    animate: vi.fn(),
    physics: vi.fn(),
    pose: vi.fn(),
    release: vi.fn(),
  };
  const sdk: CubismSdk = {
    SDK_VERSION: "5-r.4",
    initialize: vi.fn(),
    createModel: () => model,
    createMatrix: () => matrix,
    releaseContext: vi.fn(),
  };

  async function start() {
    const session = await create(
      { element: host, modelUrl: "/entry", assetUrl: (path) => `/${path}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);
    return session;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(performance, "now").mockReturnValue(0);
    vi.spyOn(Math, "random").mockReturnValue(0.2);
    host = document.createElement("div");
    document.body.append(host);
    values = specs.map((item) => item.default);
    motionCurves = [];
    const definition = {
      FileReferences: {
        Moc: "model.moc3",
        Textures: ["texture.png"],
        Physics: "model.physics3.json",
        Motions: { Idle: [{ File: "wave.motion3.json" }] },
      },
      Groups: [
        { Name: "LipSync", Target: "Parameter", Ids: ["ParamMouthOpenY"] },
        { Name: "EyeBlink", Target: "Parameter", Ids: ["ParamEyeLOpen", "ParamEyeROpen"] },
      ],
    };
    fetchResource.mockImplementation(async (url: string) => {
      if (url === "/entry") return response(definition);
      if (url === "/model.physics3.json") return response(vtsPhysicsDocument);
      return response({ Curves: motionCurves });
    });
    loadSdk.mockResolvedValue(sdk);
    model.getModel.mockReturnValue(modelData);
    model.loadMotion.mockReturnValue(motion);
    model.motionFinished.mockReturnValue(true);
    // Simulate CubismPhysics overwriting ParamAngleX/Y/Z from AngleX/Y/Z, ParamMouthOpenY from MouthOpenIn,
    // and wiping ParamBrowLAngle/RAngle to 0.06 every frame.
    model.physics.mockImplementation(() => {
      values[indexOf("ParamAngleX")] = values[indexOf("AngleX")];
      values[indexOf("ParamAngleY")] = values[indexOf("AngleY")];
      values[indexOf("ParamAngleZ")] = values[indexOf("AngleZ")];
      values[indexOf("ParamBodyAngleX")] = values[indexOf("PositionX")];
      values[indexOf("ParamBodyAngleY")] = values[indexOf("LeanInput")];
      values[indexOf("ParamBodyAngleZ")] = -values[indexOf("PositionZ")];
      values[indexOf("ParamMouthOpenY")] = values[indexOf("MouthOpenIn")];
      values[indexOf("ParamBrowLAngle")] = 0.06;
      values[indexOf("ParamBrowRAngle")] = 0.06;
      // 50% blend with physics output 0.2: pre * 0.5 + 0.2 * 0.5
      values[indexOf("ParamBrowLForm")] = values[indexOf("ParamBrowLForm")] * 0.5 + 0.1;
    });
    gl.createTexture.mockReturnValue({});
    gl.getExtension.mockReturnValue({ loseContext });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => gl as unknown as WebGLRenderingContext,
    );
    vi.stubGlobal("fetch", fetchResource);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        frame = callback;
        return 1;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    sessions.splice(0).forEach((session) => session.dispose());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("routes ambient head motion and lip sync through upstream physics proxies and yields to motions on either ID", async () => {
    const session = await start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    session.setSpeechLevel!(0.85);
    session.setMouthOpen(0.7);
    let maxYaw = 0;
    let maxBodyX = 0;
    let maxBodyZ = 0;
    let now = 0;
    for (let i = 0; i < 180; i++) {
      now += 1000 / 60;
      frame(now);
      maxYaw = Math.max(maxYaw, Math.abs(values[indexOf("ParamAngleX")]));
      maxBodyX = Math.max(maxBodyX, Math.abs(values[indexOf("ParamBodyAngleX")]));
      maxBodyZ = Math.max(maxBodyZ, Math.abs(values[indexOf("ParamBodyAngleZ")]));
    }
    expect(maxYaw).toBeGreaterThan(2);
    expect(maxBodyX).toBeGreaterThan(1.5);
    expect(maxBodyZ).toBeGreaterThan(1.5);
    expect(values[indexOf("ParamMouthOpenY")]).toBeCloseTo(0.7, 5);
    expect(session.readState()).toEqual(neutralState());

    // Motion targeting logical ParamAngleX yields ambient yaw.
    motionCurves = [{ Target: "Parameter", Id: "ParamAngleX" }];
    model.motionFinished.mockReturnValue(false);
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    const [eyes, lips] = motion.setEffectIds.mock.calls[0];
    expect(eyes.getSize()).toBe(2);
    expect(lips.getSize()).toBe(1);
    expect(lips.at(0).getString().s).toBe("ParamMouthOpenY");
    now += 20;
    frame(now);
    expect(values[indexOf("AngleX")]).toBe(0);
    expect(values[indexOf("ParamAngleX")]).toBe(0);

    // Motion targeting proxy AngleX also yields ambient yaw.
    motionCurves = [{ Target: "Parameter", Id: "AngleX" }];
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    now += 20;
    frame(now);
    expect(values[indexOf("AngleX")]).toBe(0);
  });

  it("forwards authored proxy-driven parameters, preserves non-proxied overwritten parameters, and releases smoothly", async () => {
    const session = await start();
    const authored = {
      ...neutralState(),
      parameters: { ParamAngleX: 15, ParamBrowLAngle: -0.8, ParamBrowRAngle: -0.6, ParamBrowLForm: -0.8 },
    };
    await session.apply(authored, "restore", new AbortController().signal);
    frame(0);
    expect(values[indexOf("AngleX")]).toBeCloseTo(15, 5);
    expect(values[indexOf("ParamAngleX")]).toBeCloseTo(15, 5);
    expect(values[indexOf("ParamBrowLAngle")]).toBeCloseTo(-0.8, 5);
    expect(values[indexOf("ParamBrowRAngle")]).toBeCloseTo(-0.6, 5);
    // Partial 50% physics blend on ParamBrowLForm is preserved (-0.8 * 0.5 + 0.1 = -0.3), not restored to -0.8.
    expect(values[indexOf("ParamBrowLForm")]).toBeCloseTo(-0.3, 5);
    expect(session.readState()).toEqual(authored);

    // Smoothly transition back to neutral: midpoint keeps smooth interpolation, completion hands back to physics.
    vi.mocked(performance.now).mockReturnValue(100);
    await session.apply(neutralState(), "play", new AbortController().signal);
    frame(250);
    expect(values[indexOf("AngleX")]).toBeCloseTo(7.5, 1);
    expect(values[indexOf("ParamBrowLAngle")]).toBeCloseTo(-0.4, 5);
    frame(400);
    expect(values[indexOf("AngleX")]).toBeCloseTo(0, 1);
    // Un-authored ParamBrowLAngle returns to physics control once transition finishes.
    expect(values[indexOf("ParamBrowLAngle")]).toBeCloseTo(0.06, 5);
  });
});
