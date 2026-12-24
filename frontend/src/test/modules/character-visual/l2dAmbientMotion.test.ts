import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "../../../modules/character-visual/adapters/l2d/module";
import { createL2DAmbientPose } from "../../../modules/character-visual/adapters/l2d/ambientPose";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import type { L2DControls, L2DState } from "../../../modules/character-visual/adapters/l2d/state";
import { neutralState } from "../../../modules/character-visual/adapters/l2d/state";
import type { CubismSdk, SdkModel } from "../../../modules/character-visual/adapters/l2d/sdk";

const loadSdk = vi.hoisted(() => vi.fn());
vi.mock("../../../modules/character-visual/adapters/l2d/sdk", () => ({ loadSdk }));

const specs = [
  { id: "ParamAngleX", min: -30, max: 30, default: 0 },
  { id: "ParamAngleY", min: -30, max: 30, default: 0 },
  { id: "ParamAngleZ", min: -30, max: 30, default: 0 },
  { id: "ParamBodyAngleX", min: -10, max: 10, default: 0 },
  { id: "ParamBodyAngleY", min: -10, max: 10, default: 0 },
  { id: "ParamBodyAngleZ", min: -10, max: 10, default: 0 },
  { id: "ParamBreath", min: 0, max: 1, default: 0 },
  { id: "ParamEyeBallX", min: -1, max: 1, default: 0 },
  { id: "ParamEyeBallY", min: -1, max: 1, default: 0 },
  { id: "ParamEyeLOpen", min: 0, max: 1, default: 1 },
  { id: "ParamEyeROpen", min: 0, max: 1, default: 1 },
  { id: "ParamMouthOpenY", min: 0, max: 1, default: 0 },
  { id: "ParamMouthForm", min: -1, max: 1, default: 0 },
];

const indexOf = (id: string) => specs.findIndex((item) => item.id === id);

let values: number[];
let frame: FrameRequestCallback;
let host: HTMLDivElement;
let definition: Record<string, unknown>;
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
const motion = { release: vi.fn(), setEffectIds: vi.fn() };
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
const reportError = vi.fn();

async function start() {
  const session = await create(
    { element: host, modelUrl: "/entry", assetUrl: (path) => `/${path}`, reportError },
    new AbortController().signal,
  );
  sessions.push(session);
  return session;
}

function advance(startMs: number, steps: number, stepMs = 1000 / 60) {
  let now = startMs;
  for (let i = 0; i < steps; i++) {
    now += stepMs;
    frame(now);
  }
  return now;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(performance, "now").mockReturnValue(0);
  vi.spyOn(Math, "random").mockReturnValue(0.2);
  host = document.createElement("div");
  document.body.append(host);
  values = specs.map((item) => item.default);
  motionCurves = [];
  definition = {
    FileReferences: {
      Moc: "model.moc3",
      Textures: ["texture.png"],
      Motions: { Idle: [{ File: "wave.motion3.json" }] },
    },
    Groups: [
      { Name: "LipSync", Target: "Parameter", Ids: ["ParamMouthOpenY"] },
      { Name: "EyeBlink", Target: "Parameter", Ids: ["ParamEyeLOpen", "ParamEyeROpen"] },
    ],
  };
  fetchResource.mockImplementation(async (url: string) => {
    if (url === "/entry") return response(definition);
    return response({ Curves: motionCurves });
  });
  loadSdk.mockResolvedValue(sdk);
  model.getModel.mockReturnValue(modelData);
  model.loadMotion.mockReturnValue(motion);
  model.motionFinished.mockReturnValue(true);
  gl.createTexture.mockReturnValue({});
  gl.getExtension.mockReturnValue({ loseContext });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => gl as unknown as WebGLRenderingContext);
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

describe("Live2D shared ambient micro-motions", () => {
  it("drives ParamBreath continuously, clamps to bounds, yields to active motions, and keeps readState clean", async () => {
    const session = await start();
    const saved = { ...neutralState(), parameters: { ParamBreath: 0.2 } };
    await session.apply(saved, "restore", new AbortController().signal);
    frame(0);
    const breaths: number[] = [];
    let now = 0;
    for (let i = 0; i < 300; i++) {
      now += 1000 / 60;
      frame(now);
      breaths.push(values[indexOf("ParamBreath")]);
    }
    expect(Math.max(...breaths)).toBeGreaterThan(0.5);
    expect(breaths.every((value) => value >= 0.2 && value <= 1)).toBe(true);
    expect(session.readState()).toEqual(saved);

    motionCurves = [{ Target: "Parameter", Id: "ParamBreath" }];
    model.motionFinished.mockReturnValue(false);
    await session.apply({ ...saved, motion: "wave.motion3.json" }, "play", new AbortController().signal);
    now = advance(now, 30);
    expect(values[indexOf("ParamBreath")]).toBeCloseTo(0.2, 5);
    model.motionFinished.mockReturnValue(true);
    advance(now, 60);
    expect(values[indexOf("ParamBreath")]).toBeGreaterThan(0.2);
  });

  it("drives eye gaze, delayed head follow, and speech refocus on attention changes", async () => {
    const session = await start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    session.setAttention!("thinking");
    let now = advance(0, 33);
    const gazeSign = Math.sign(values[indexOf("ParamEyeBallX")]);
    expect(Math.abs(values[indexOf("ParamEyeBallX")])).toBeGreaterThan(0.1);
    expect(values[indexOf("ParamEyeBallY")]).toBeGreaterThan(0.04);
    const yawBeforeHeadFollow = values[indexOf("ParamAngleX")];

    now = advance(now, 35);
    expect((values[indexOf("ParamAngleX")] - yawBeforeHeadFollow) * gazeSign).toBeGreaterThan(1.0);
    expect(values[indexOf("ParamAngleY")]).toBeGreaterThan(0.3);

    session.setAttention!("responding");
    now = advance(now, 90);
    expect(Math.abs(values[indexOf("ParamEyeBallX")])).toBeLessThan(0.01);

    session.setAttention!("thinking");
    now = advance(now, 60);
    session.setSpeechLevel!(0.6);
    now = advance(now, 40);
    expect(Math.abs(values[indexOf("ParamEyeBallX")])).toBeLessThan(0.05);
  });

  it("animates idle head and body sway continuously, yields body axes to active motions, and pauses in edit/reduced motion", async () => {
    const preference = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => preference),
    );
    const session = await start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    const headX: number[] = [];
    const headZ: number[] = [];
    const bodyX: number[] = [];
    const bodyY: number[] = [];
    const bodyZ: number[] = [];
    let now = 0;
    for (let i = 0; i < 420; i++) {
      now += 1000 / 60;
      frame(now);
      headX.push(values[indexOf("ParamAngleX")]);
      headZ.push(values[indexOf("ParamAngleZ")]);
      bodyX.push(values[indexOf("ParamBodyAngleX")]);
      bodyY.push(values[indexOf("ParamBodyAngleY")]);
      bodyZ.push(values[indexOf("ParamBodyAngleZ")]);
    }
    const span = (series: number[]) => Math.max(...series) - Math.min(...series);
    expect(span(headX)).toBeGreaterThan(3);
    expect(span(headZ)).toBeGreaterThan(3);
    expect(span(bodyX)).toBeGreaterThan(2);
    expect(span(bodyY)).toBeGreaterThan(1.5);
    expect(span(bodyZ)).toBeGreaterThan(2);
    expect(bodyX.every((value) => value >= -10 && value <= 10)).toBe(true);
    expect(bodyY.every((value) => value >= -10 && value <= 10)).toBe(true);
    expect(bodyZ.every((value) => value >= -10 && value <= 10)).toBe(true);
    expect(session.readState()).toEqual(neutralState());

    // Motion controlling ParamBodyAngleX yields only that body axis.
    motionCurves = [{ Target: "Parameter", Id: "ParamBodyAngleX" }];
    model.motionFinished.mockReturnValue(false);
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    now = advance(now, 30);
    expect(values[indexOf("ParamBodyAngleX")]).toBe(0);

    // Edit mode and reduced-motion pause idle head & body sway completely.
    model.motionFinished.mockReturnValue(true);
    await session.apply(neutralState(), "edit", new AbortController().signal);
    now = advance(now, 10);
    expect(values[indexOf("ParamAngleX")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleX")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleY")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleZ")]).toBe(0);

    preference.matches = true;
    await session.apply(neutralState(), "restore", new AbortController().signal);
    advance(now, 120);
    expect(values[indexOf("ParamAngleX")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleX")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleY")]).toBe(0);
    expect(values[indexOf("ParamBodyAngleZ")]).toBe(0);
  });

  it("yields eye gaze to eye motions and retains full gaze in eyes when head motions play", async () => {
    const session = await start();
    motionCurves = [{ Target: "Parameter", Id: "ParamAngleX" }];
    model.motionFinished.mockReturnValue(false);
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    frame(0);
    session.setAttention!("thinking");
    let now = advance(0, 60);
    // Single-axis head motion disables head follow compensation so the eyes keep the full gaze offset.
    expect(values[indexOf("ParamAngleX")]).toBe(0);
    expect(Math.abs(values[indexOf("ParamEyeBallX")])).toBeGreaterThan(0.25);

    motionCurves = [
      { Target: "Parameter", Id: "ParamAngleX" },
      { Target: "Parameter", Id: "ParamAngleY" },
    ];
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    now = advance(now, 60);
    expect(values[indexOf("ParamAngleX")]).toBe(0);
    expect(Math.abs(values[indexOf("ParamEyeBallX")])).toBeGreaterThan(0.2);

    motionCurves = [{ Target: "Parameter", Id: "ParamEyeBallX" }];
    await session.apply({ ...neutralState(), motion: "wave.motion3.json" }, "play", new AbortController().signal);
    now = advance(now, 40);
    expect(values[indexOf("ParamEyeBallX")]).toBe(0);
    expect(values[indexOf("ParamEyeBallY")]).toBe(0);
  });

  it("triggers contextual blinks on speech events and attention transitions, and disables overlays in edit/reduced motion", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.8);
    const preference = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => preference),
    );
    const session = await start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    session.notifySpeechEvent!("started");
    let minOpen = 1;
    for (let t = 20; t <= 400; t += 20) {
      frame(t);
      minOpen = Math.min(minOpen, values[indexOf("ParamEyeLOpen")]);
    }
    expect(minOpen).toBe(0);

    await session.apply(neutralState(), "edit", new AbortController().signal);
    session.notifySpeechEvent!("finished");
    frame(600);
    frame(750);
    expect(values[indexOf("ParamBreath")]).toBe(0);
    expect(values[indexOf("ParamEyeBallX")]).toBe(0);
    expect(values[indexOf("ParamEyeLOpen")]).toBe(1);

    preference.matches = true;
    await session.apply(neutralState(), "restore", new AbortController().signal);
    session.setAttention!("thinking");
    session.notifySpeechEvent!("started");
    advance(1000, 90);
    expect(values[indexOf("ParamBreath")]).toBe(0);
    expect(values[indexOf("ParamEyeBallX")]).toBe(0);
    expect(values[indexOf("ParamAngleX")]).toBe(0);
  });

  it("ignores non-finite values and clamps ambient pose safely", () => {
    const controls: L2DControls = { parameters: specs, expressions: [], motions: [] };
    const indexes = new Map(specs.map((item, i) => [item.id, i]));
    const pose = createL2DAmbientPose(controls, indexes);
    expect(pose.canFollowHead(new Set())).toBe(true);
    expect(pose.canFollowHead(new Set(["ParamAngleX"]))).toBe(false);
    expect(pose.canFollowHead(new Set(["ParamAngleY"]))).toBe(false);
    expect(pose.canFollowHead(new Set(["ParamAngleZ"]))).toBe(true);
    const singleAxisControls: L2DControls = {
      parameters: [specs[indexOf("ParamAngleX")], specs[indexOf("ParamEyeBallX")]],
      expressions: [],
      motions: [],
    };
    const singleAxisPose = createL2DAmbientPose(
      singleAxisControls,
      new Map([
        ["ParamAngleX", 0],
        ["ParamEyeBallX", 1],
      ]),
    );
    expect(singleAxisPose.canFollowHead(new Set())).toBe(false);
    pose.apply(modelData, new Set(), {
      head: { yaw: Number.NaN, pitch: Number.POSITIVE_INFINITY, roll: 0 },
      breathLift: Number.NaN,
      gaze: { yaw: Number.NaN, pitch: Number.NaN },
    });
    expect(values).toEqual(specs.map((item) => item.default));
    pose.apply(modelData, new Set(), {
      head: { yaw: 10, pitch: -10, roll: 10 },
      breathLift: 5,
      gaze: { yaw: 10, pitch: -10 },
    });
    expect(values[indexOf("ParamAngleX")]).toBe(30);
    expect(values[indexOf("ParamAngleY")]).toBe(-30);
    expect(values[indexOf("ParamAngleZ")]).toBe(30);
    expect(values[indexOf("ParamBreath")]).toBe(1);
    expect(values[indexOf("ParamEyeBallX")]).toBe(1);
    expect(values[indexOf("ParamEyeBallY")]).toBe(-1);
  });

  it("falls back to standard mouth and blink parameters when model3.json omits Groups", async () => {
    definition.Groups = [];
    const session = await start();
    expect(session.capabilities.mouth).toBe(true);
    expect(session.capabilities.blink).toBe(true);
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    session.setMouthOpen(0.75);
    frame(20);
    expect(values[indexOf("ParamMouthOpenY")]).toBeCloseTo(0.75);
    session.notifySpeechEvent!("started");
    let minLeft = 1;
    let minRight = 1;
    for (let t = 40; t <= 400; t += 20) {
      frame(t);
      minLeft = Math.min(minLeft, values[indexOf("ParamEyeLOpen")]);
      minRight = Math.min(minRight, values[indexOf("ParamEyeROpen")]);
    }
    expect(minLeft).toBe(0);
    expect(minRight).toBe(0);
  });

  it("applies multi-vowel viseme modulation to mouth opening and un-authored ParamMouthForm", async () => {
    const session = await start();
    await session.apply(neutralState(), "restore", new AbortController().signal);
    frame(0);
    session.setMouthVisemes!({ aa: 0, ih: 0.8, ou: 0, ee: 0.2, oh: 0 });
    frame(20);
    expect(values[indexOf("ParamMouthOpenY")]).toBeGreaterThan(0.5);
    expect(values[indexOf("ParamMouthForm")]).toBeGreaterThan(0.2);

    session.setMouthVisemes!({ aa: 0, ih: 0, ou: 0.9, ee: 0, oh: 0.1 });
    frame(40);
    expect(values[indexOf("ParamMouthForm")]).toBeLessThan(-0.2);

    // Explicitly authored ParamMouthForm (e.g. a saved smile) is preserved untouched.
    await session.apply(
      { ...neutralState(), parameters: { ParamMouthForm: 0.6 } },
      "restore",
      new AbortController().signal,
    );
    frame(60);
    expect(values[indexOf("ParamMouthForm")]).toBe(0.6);

    // Edit mode clears active visemes.
    await session.apply(neutralState(), "edit", new AbortController().signal);
    frame(80);
    expect(values[indexOf("ParamMouthOpenY")]).toBe(0);
    expect(values[indexOf("ParamMouthForm")]).toBe(0);
  });
});
