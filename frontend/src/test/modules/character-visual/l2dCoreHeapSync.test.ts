import { afterEach, describe, expect, it } from "vitest";
import {
  rebindLive2DCoreViews,
  registerLive2DCoreModel,
  syncLive2DCoreModelsAfterFailure,
  unregisterLive2DCoreModel,
} from "../../../modules/character-visual/adapters/l2d/coreHeapSync";
import type { SdkModel, SdkUserModel } from "../../../modules/character-visual/adapters/l2d/sdk";

interface FakeCoreState {
  buffer: ArrayBuffer;
  values: Float32Array;
  minimumValues: Float32Array;
  maximumValues: Float32Array;
  opacities: Float32Array;
  masks: Int32Array[];
}

function createFakeHeap(byteLength: number): FakeCoreState {
  const buffer = new ArrayBuffer(byteLength);
  return {
    buffer,
    values: new Float32Array(buffer, 0, 4),
    minimumValues: new Float32Array(buffer, 16, 4),
    maximumValues: new Float32Array(buffer, 32, 4),
    opacities: new Float32Array(buffer, 48, 2),
    masks: [new Int32Array(buffer, 64, 2)],
  };
}

function createMockModel(ptr: number, heap: FakeCoreState) {
  const clipContext = {
    _clippingIdList: heap.masks[0],
    _clippedDrawableIndexList: [0],
  };
  const coreModel = {
    _ptr: ptr,
    parameters: {
      values: heap.values,
      minimumValues: heap.minimumValues,
      maximumValues: heap.maximumValues,
    },
    parts: { opacities: heap.opacities },
    drawables: { masks: heap.masks },
  };
  const sdkModel = {
    _model: coreModel,
    _parameterValues: heap.values,
    _parameterMinimumValues: heap.minimumValues,
    _parameterMaximumValues: heap.maximumValues,
    _partOpacities: heap.opacities,
  } as unknown as SdkModel & {
    _model: typeof coreModel;
    _parameterValues: Float32Array;
    _parameterMinimumValues: Float32Array;
    _parameterMaximumValues: Float32Array;
    _partOpacities: Float32Array;
  };
  const userModel = {
    getRenderer: () => ({
      _clippingManager: {
        _clippingContextListForMask: {
          getSize: () => 1,
          at: () => clipContext,
        },
      },
    }),
  } as unknown as SdkUserModel;
  return { userModel, sdkModel, coreModel, clipContext };
}

describe("Live2D Core WASM heap view rebinding", () => {
  const registered: SdkModel[] = [];
  const originalCore = (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore;

  afterEach(() => {
    for (const model of registered.splice(0)) unregisterLive2DCoreModel(model);
    if (originalCore === undefined) {
      delete (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore;
    } else {
      (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore = originalCore;
    }
  });

  it("rebinds older active models when a second model load grows Live2DCubismCore's heap buffer", () => {
    let activeHeap = createFakeHeap(1024);
    (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore = {
      Parameters: class {
        values = activeHeap.values;
        minimumValues = activeHeap.minimumValues;
        maximumValues = activeHeap.maximumValues;
        constructor(public ptr: number) {}
      },
      Parts: class {
        opacities = activeHeap.opacities;
        constructor(public ptr: number) {}
      },
      Drawables: class {
        masks = activeHeap.masks;
        constructor(public ptr: number) {}
      },
    };

    const main = createMockModel(1001, activeHeap);
    registered.push(main.sdkModel);
    registerLive2DCoreModel(main.userModel, main.sdkModel);
    const oldBuffer = main.sdkModel._parameterValues.buffer;

    // Second model load (e.g. entering mini-avatar mode) triggers Emscripten heap growth.
    activeHeap = createFakeHeap(2048);
    const mini = createMockModel(2002, activeHeap);
    registered.push(mini.sdkModel);
    registerLive2DCoreModel(mini.userModel, mini.sdkModel);

    expect(main.sdkModel._parameterValues.buffer).toBe(activeHeap.buffer);
    expect(main.sdkModel._parameterValues.buffer).not.toBe(oldBuffer);
    expect(main.coreModel.parameters.values).toBe(activeHeap.values);
    expect(main.sdkModel._parameterMinimumValues).toBe(activeHeap.minimumValues);
    expect(main.sdkModel._parameterMaximumValues).toBe(activeHeap.maximumValues);
    expect(main.sdkModel._partOpacities).toBe(activeHeap.opacities);
    expect(main.clipContext._clippingIdList).toBe(activeHeap.masks[0]);

    // Disposing mini must leave main bound cleanly and skip released models on subsequent growth.
    unregisterLive2DCoreModel(mini.sdkModel);
    mini.coreModel._ptr = 0;
    activeHeap = createFakeHeap(4096);
    const third = createMockModel(3003, activeHeap);
    registered.push(third.sdkModel);
    registerLive2DCoreModel(third.userModel, third.sdkModel);

    expect(main.sdkModel._parameterValues.buffer).toBe(activeHeap.buffer);
    expect(mini.sdkModel._parameterValues.buffer).not.toBe(activeHeap.buffer);
  });

  it("reconciles active models if a failed loadModel grew Core's heap before throwing", () => {
    let activeHeap = createFakeHeap(1024);
    (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore = {
      Parameters: class {
        values = activeHeap.values;
        minimumValues = activeHeap.minimumValues;
        maximumValues = activeHeap.maximumValues;
      },
      Parts: class {
        opacities = activeHeap.opacities;
      },
      Drawables: class {
        masks = activeHeap.masks;
      },
    };

    const main = createMockModel(1001, activeHeap);
    registered.push(main.sdkModel);
    registerLive2DCoreModel(main.userModel, main.sdkModel);

    // No growth yet -> no-op.
    syncLive2DCoreModelsAfterFailure();
    expect(main.sdkModel._parameterValues.buffer).toBe(activeHeap.buffer);

    // Simulated growth during a failed loadModel() call.
    activeHeap = createFakeHeap(2048);
    syncLive2DCoreModelsAfterFailure();
    expect(main.sdkModel._parameterValues.buffer).toBe(activeHeap.buffer);

    // Models without Core globals or zero pointers degrade safely.
    delete (globalThis as { Live2DCubismCore?: unknown }).Live2DCubismCore;
    expect(rebindLive2DCoreViews(main.userModel, main.sdkModel)).toBe(false);
  });
});
