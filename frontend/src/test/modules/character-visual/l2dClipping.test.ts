import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_MASK_BUFFERS,
  MULTI_BUFFER_MASKS_PER_TEXTURE,
  SINGLE_BUFFER_MAX_MASKS,
  countUniqueClippingMasks,
  resolveClippingConfiguration,
  type ClippingModel,
} from "../../../modules/character-visual/adapters/l2d/clipping";
import { create } from "../../../modules/character-visual/adapters/l2d/module";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import type { CubismSdk, SdkModel } from "../../../modules/character-visual/adapters/l2d/sdk";
import type { L2DControls, L2DState } from "../../../modules/character-visual/adapters/l2d/state";

const loadSdk = vi.hoisted(() => vi.fn());
vi.mock("../../../modules/character-visual/adapters/l2d/sdk", () => ({ loadSdk }));

function makeClippingModel(masksPerDrawable: ReadonlyArray<readonly number[]>): ClippingModel {
  return {
    getDrawableCount: () => masksPerDrawable.length,
    getDrawableMaskCounts: () => Int32Array.from(masksPerDrawable.map((item) => item.length)),
    getDrawableMasks: () => masksPerDrawable.map((item) => Int32Array.from(item)),
  };
}

function makeUniqueMasks(count: number): ClippingModel {
  return makeClippingModel(Array.from({ length: count }, (_, index) => [index]));
}

describe("Live2D clipping mask allocation", () => {
  it("counts unique mask combinations independently of mask order and ignores unmasked drawables", () => {
    expect(countUniqueClippingMasks(makeClippingModel([]))).toBe(0);
    expect(countUniqueClippingMasks(makeClippingModel([[], [10], [10], [2, 9], [9, 2], [2, 9, 15], [15, 2, 9]]))).toBe(
      3,
    );
  });

  it("handles mismatched mask count/list lengths defensively", () => {
    const sparse: ClippingModel = {
      getDrawableCount: () => 4,
      getDrawableMaskCounts: () => [2, 1, 3, 1],
      getDrawableMasks: () => [
        [8, 3, 99], // trailing entry past maskCounts[0] must be ignored
        undefined as unknown as number[],
        [3, 8], // matches [8, 3] after clamping to masks.length = 2
        [], // empty despite count = 1
      ],
    };
    expect(countUniqueClippingMasks(sparse)).toBe(1);
  });

  it("keeps single mask buffer up to 36 masks, scales by 32 per buffer up to 256, and falls back to high precision above that", () => {
    expect(resolveClippingConfiguration(makeUniqueMasks(0))).toEqual({
      maskCount: 0,
      maskBufferCount: 1,
      highPrecision: false,
    });
    expect(resolveClippingConfiguration(makeUniqueMasks(SINGLE_BUFFER_MAX_MASKS))).toEqual({
      maskCount: 36,
      maskBufferCount: 1,
      highPrecision: false,
    });
    expect(resolveClippingConfiguration(makeUniqueMasks(SINGLE_BUFFER_MAX_MASKS + 1))).toEqual({
      maskCount: 37,
      maskBufferCount: 2,
      highPrecision: false,
    });
    // Commercial models such as 49-mask avatars must allocate 2 render textures (64 slots).
    expect(resolveClippingConfiguration(makeUniqueMasks(49))).toEqual({
      maskCount: 49,
      maskBufferCount: 2,
      highPrecision: false,
    });
    expect(resolveClippingConfiguration(makeUniqueMasks(2 * MULTI_BUFFER_MASKS_PER_TEXTURE))).toEqual({
      maskCount: 64,
      maskBufferCount: 2,
      highPrecision: false,
    });
    expect(resolveClippingConfiguration(makeUniqueMasks(2 * MULTI_BUFFER_MASKS_PER_TEXTURE + 1))).toEqual({
      maskCount: 65,
      maskBufferCount: 3,
      highPrecision: false,
    });
    const maxBatched = MAX_MASK_BUFFERS * MULTI_BUFFER_MASKS_PER_TEXTURE;
    expect(resolveClippingConfiguration(makeUniqueMasks(maxBatched))).toEqual({
      maskCount: maxBatched,
      maskBufferCount: MAX_MASK_BUFFERS,
      highPrecision: false,
    });
    expect(resolveClippingConfiguration(makeUniqueMasks(maxBatched + 1))).toEqual({
      maskCount: maxBatched + 1,
      maskBufferCount: 1,
      highPrecision: true,
    });
  });

  describe("renderer initialization in l2d adapter", () => {
    const sessions: AvatarSession<L2DState, L2DControls>[] = [];
    let host: HTMLDivElement;
    let clippingSource: ClippingModel;
    const renderer = {
      startUp: vi.fn(),
      setIsPremultipliedAlpha: vi.fn(),
      useHighPrecisionMask: vi.fn(),
      bindTexture: vi.fn(),
      setMvpMatrix: vi.fn(),
      setRenderState: vi.fn(),
      drawModel: vi.fn(),
    };
    const matrix = { scale: vi.fn(), multiplyByMatrix: vi.fn() };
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
    const modelData: SdkModel = {
      getParameterCount: () => 0,
      getParameterId: () => ({ getString: () => ({ s: "" }) }),
      getParameterMinimumValue: () => 0,
      getParameterMaximumValue: () => 1,
      getParameterDefaultValue: () => 0,
      getParameterValueByIndex: () => 0,
      setParameterValueByIndex: vi.fn(),
      getPartCount: () => 0,
      getPartOpacityByIndex: () => 1,
      setPartOpacityByIndex: vi.fn(),
      getDrawableCount: () => clippingSource.getDrawableCount(),
      getDrawableMaskCounts: () => clippingSource.getDrawableMaskCounts(),
      getDrawableMasks: () => clippingSource.getDrawableMasks(),
      getCanvasWidth: () => 2,
      getCanvasHeight: () => 3,
      update: vi.fn(),
    };
    const model = {
      loadModel: vi.fn(),
      loadMotion: vi.fn(() => null),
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

    beforeEach(() => {
      vi.resetAllMocks();
      host = document.createElement("div");
      document.body.append(host);
      clippingSource = makeUniqueMasks(0);
      loadSdk.mockResolvedValue(sdk);
      model.getModel.mockReturnValue(modelData);
      gl.createTexture.mockReturnValue({});
      gl.getExtension.mockReturnValue({ loseContext });
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
        () => gl as unknown as WebGLRenderingContext,
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          arrayBuffer: async () =>
            new TextEncoder().encode(JSON.stringify({ FileReferences: { Moc: "model.moc3", Textures: [] } }))
              .buffer as ArrayBuffer,
        })),
      );
      vi.stubGlobal(
        "requestAnimationFrame",
        vi.fn(() => 1),
      );
      vi.stubGlobal("cancelAnimationFrame", vi.fn());
    });

    afterEach(() => {
      sessions.splice(0).forEach((session) => session.dispose());
      host.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    async function mountSession() {
      const session = await create(
        { element: host, modelUrl: "/entry", assetUrl: (path) => `/${path}`, reportError: vi.fn() },
        new AbortController().signal,
      );
      sessions.push(session);
      return session;
    }

    it("passes maskBufferCount=1 for standard models without enabling high-precision masks", async () => {
      clippingSource = makeUniqueMasks(12);
      await mountSession();
      expect(model.createRenderer).toHaveBeenCalledWith(1);
      expect(renderer.useHighPrecisionMask).not.toHaveBeenCalled();
    });

    it("passes maskBufferCount=2 for 49-mask models so clipping buffers do not overflow", async () => {
      clippingSource = makeUniqueMasks(49);
      await mountSession();
      expect(model.createRenderer).toHaveBeenCalledWith(2);
      expect(renderer.useHighPrecisionMask).not.toHaveBeenCalled();
    });

    it("enables high-precision masking when unique masks exceed the multi-buffer cap", async () => {
      clippingSource = makeUniqueMasks(MAX_MASK_BUFFERS * MULTI_BUFFER_MASKS_PER_TEXTURE + 1);
      await mountSession();
      expect(model.createRenderer).toHaveBeenCalledWith(1);
      expect(renderer.useHighPrecisionMask).toHaveBeenCalledWith(true);
    });
  });
});
