import { afterEach, beforeEach, vi } from "vitest";
import { create } from "../../modules/character-visual/adapters/l2d/module";
import type { AvatarSession } from "../../modules/character-visual/contracts";
import type { L2DState, L2DControls } from "../../modules/character-visual/adapters/l2d/state";
import type { CubismSdk, SdkModel, SdkParameterIds } from "../../modules/character-visual/adapters/l2d/sdk";

const loadSdk = vi.hoisted(() => vi.fn());
vi.mock("../../modules/character-visual/adapters/l2d/sdk", () => ({ loadSdk }));

const ids = ["ParamAngleX", "ParamMouthOpenY", "ParamEyeLOpen", "ParamMouthForm"];
const defaults = [0, 0, 1, 0.5];
let values: number[];
let frame: FrameRequestCallback;
let host: HTMLDivElement;
let definition: Record<string, unknown>;
const sessions: AvatarSession<L2DState, L2DControls>[] = [];
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer;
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
  getParameterCount: () => ids.length,
  getParameterId: (index) => ({ getString: () => ({ s: ids[index] }) }),
  getParameterMinimumValue: (index) => (index === 0 ? -30 : 0),
  getParameterMaximumValue: (index) => (index === 0 ? 30 : 1),
  getParameterDefaultValue: (index) => defaults[index],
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
function createMotion() {
  let eyes: SdkParameterIds | null = null;
  let lips: SdkParameterIds | null = null;
  return {
    release: vi.fn(),
    setEffectIds: vi.fn((eyeIds: SdkParameterIds, lipIds: SdkParameterIds) => {
      eyes = eyeIds;
      lips = lipIds;
    }),
    update() {
      // Match Cubism 5-r.4's unconditional reads on the first active frame.
      eyes!.getSize();
      lips!.getSize();
    },
  };
}

function createModel(data = modelData) {
  let active: ReturnType<typeof createMotion> | undefined;
  const reset = () => {
    active = undefined;
  };
  return {
    loadModel: vi.fn(),
    loadMotion: vi.fn(createMotion),
    loadPhysics: vi.fn(),
    loadPose: vi.fn(),
    getModel: vi.fn(() => data),
    getModelMatrix: () => matrix,
    createRenderer: vi.fn(),
    getRenderer: () => renderer,
    resetMotion: vi.fn(reset),
    play: vi.fn((motion: ReturnType<typeof createMotion>) => {
      active = motion;
    }),
    motionFinished: vi.fn(() => true),
    animate: vi.fn(() => active?.update()),
    physics: vi.fn(),
    pose: vi.fn(),
    release: vi.fn(reset),
  };
}
let model: ReturnType<typeof createModel>;
const sdk: CubismSdk = {
  SDK_VERSION: "5-r.4",
  initialize: vi.fn(),
  createModel: () => model,
  createMatrix: () => matrix,
  releaseContext: vi.fn(),
};
const reportError = vi.fn();
const mount = () => ({ element: host, modelUrl: "/entry", assetUrl: (path: string) => `/${path}`, reportError });
async function start(signal = new AbortController().signal) {
  const session = await create(mount(), signal);
  sessions.push(session);
  return session;
}
const response = (value: unknown) => ({ ok: true, arrayBuffer: async () => json(value) });

beforeEach(() => {
  vi.resetAllMocks();
  model = createModel();
  vi.spyOn(performance, "now").mockReturnValue(0);
  host = document.createElement("div");
  document.body.append(host);
  values = [...defaults];
  definition = {
    FileReferences: {
      Moc: "model.moc3",
      Textures: ["texture.png"],
      Physics: "physics.json",
      Pose: "pose.json",
      Expressions: [{ File: "add.exp3.json" }, { File: "multiply.exp3.json" }, { File: "overwrite.exp3.json" }],
      Motions: { Idle: [{ File: "wave.motion3.json" }] },
    },
    Groups: [
      { Name: "LipSync", Target: "Parameter", Ids: [ids[1]] },
      { Name: "EyeBlink", Target: "Parameter", Ids: [ids[2]] },
    ],
  };
  fetchResource.mockImplementation(async (url: string) => {
    if (url === "/entry") return response(definition);
    if (url.endsWith("exp3.json"))
      return response({
        Parameters: [
          {
            Id: ids[0],
            Value: url.startsWith("/add") ? 2 : url.startsWith("/multiply") ? 0.5 : 12,
            Blend: url.startsWith("/add") ? "Add" : url.startsWith("/multiply") ? "Multiply" : "Overwrite",
          },
        ],
      });
    return response({ Curves: [{ Target: "Parameter", Id: ids[2] }] });
  });
  loadSdk.mockResolvedValue(sdk);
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

export const runtime = {
  json,
  loadSdk,
  ids,
  defaults,
  get values() {
    return values;
  },
  get frame() {
    return frame;
  },
  get host() {
    return host;
  },
  get definition() {
    return definition;
  },
  set definition(value) {
    definition = value;
  },
  sessions,
  fetchResource,
  bitmap,
  loseContext,
  gl,
  matrix,
  renderer,
  modelData,
  createMotion,
  createModel,
  get motion() {
    return model.play.mock.calls[0][0];
  },
  get model() {
    return model;
  },
  sdk,
  reportError,
  mount,
  start,
  response,
};
