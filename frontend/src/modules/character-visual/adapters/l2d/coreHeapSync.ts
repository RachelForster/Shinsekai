import type { SdkModel, SdkUserModel } from "./sdk";

interface CoreModelArrays {
  values: Float32Array;
  minimumValues: Float32Array;
  maximumValues: Float32Array;
}

interface CorePartsArrays {
  opacities: Float32Array;
}

interface CoreDrawablesArrays {
  masks?: ArrayLike<ArrayLike<number>>;
}

interface CoreModelInternal {
  _ptr?: number;
  parameters?: CoreModelArrays;
  parts?: CorePartsArrays;
  drawables?: CoreDrawablesArrays;
}

interface ClippingContextInternal {
  _clippingIdList?: ArrayLike<number>;
  _clippedDrawableIndexList?: ArrayLike<number>;
}

interface ClippingListInternal {
  getSize?: () => number;
  at?: (index: number) => ClippingContextInternal | null | undefined;
}

interface UserModelInternal {
  getRenderer?: () => {
    _clippingManager?: {
      _clippingContextListForMask?: ClippingListInternal;
    };
  } | null;
}

interface SdkModelInternal extends SdkModel {
  _model?: CoreModelInternal | null;
  _parameterValues?: Float32Array | null;
  _parameterMinimumValues?: Float32Array | null;
  _parameterMaximumValues?: Float32Array | null;
  _partOpacities?: Float32Array | null;
}

interface Live2DCubismCoreConstructors {
  Parameters?: new (ptr: number) => CoreModelArrays;
  Parts?: new (ptr: number) => CorePartsArrays;
  Drawables?: new (ptr: number) => CoreDrawablesArrays;
}

interface LiveModelEntry {
  userModel: SdkUserModel;
  sdkModel: SdkModelInternal;
}

const liveModels = new Map<SdkModel, LiveModelEntry>();

function cubismCore(): Live2DCubismCoreConstructors | undefined {
  return (globalThis as { Live2DCubismCore?: Live2DCubismCoreConstructors }).Live2DCubismCore;
}

function modelHeapBuffer(sdkModel: SdkModelInternal): ArrayBufferLike | undefined {
  return sdkModel._model?.parameters?.values?.buffer;
}

function refreshClippingMasks(userModel: SdkUserModel, drawables: CoreDrawablesArrays): void {
  const masks = drawables.masks;
  if (!masks) return;
  const list = (userModel as unknown as UserModelInternal).getRenderer?.()?._clippingManager
    ?._clippingContextListForMask;
  if (!list || typeof list.getSize !== "function" || typeof list.at !== "function") return;
  const count = list.getSize();
  for (let i = 0; i < count; i++) {
    const clippingContext: ClippingContextInternal | null | undefined = list.at(i);
    const firstDrawable = clippingContext?._clippedDrawableIndexList?.[0];
    if (clippingContext && typeof firstDrawable === "number" && masks[firstDrawable]) {
      clippingContext._clippingIdList = masks[firstDrawable];
    }
  }
}

/**
 * Rebind a live Cubism model's JS TypedArray views onto the current Live2DCubismCore heap.
 *
 * When a second Live2D model loads (e.g. entering mini-avatar mode, opening a speaker portrait,
 * or showing multiple Live2D characters), Emscripten may grow Core's linear memory into a new
 * `ArrayBuffer`, leaving previously created `Parameters` / `Parts` / `Drawables` views pointing
 * at the stale pre-growth buffer so the older model stops visually updating.
 */
export function rebindLive2DCoreViews(
  userModel: SdkUserModel,
  sdkModel: SdkModel,
  prebuiltParameters?: CoreModelArrays,
): boolean {
  const core = cubismCore();
  if (!core?.Parameters || !core.Parts || !core.Drawables) return false;
  const internal = sdkModel as SdkModelInternal;
  const coreModel = internal._model;
  const ptr = coreModel?._ptr;
  if (!coreModel || typeof ptr !== "number" || ptr === 0) return false;

  const parameters = prebuiltParameters ?? new core.Parameters(ptr);
  const parts = new core.Parts(ptr);
  const drawables = new core.Drawables(ptr);

  coreModel.parameters = parameters;
  coreModel.parts = parts;
  coreModel.drawables = drawables;
  internal._parameterValues = parameters.values;
  internal._parameterMinimumValues = parameters.minimumValues;
  internal._parameterMaximumValues = parameters.maximumValues;
  internal._partOpacities = parts.opacities;
  refreshClippingMasks(userModel, drawables);
  return true;
}

/**
 * Register a freshly loaded model and rebind any older active models whose Core views
 * still reference a pre-growth `ArrayBuffer`.
 */
export function registerLive2DCoreModel(userModel: SdkUserModel, sdkModel: SdkModel): void {
  const internal = sdkModel as SdkModelInternal;
  const currentBuffer = modelHeapBuffer(internal);
  liveModels.set(sdkModel, { userModel, sdkModel: internal });
  if (!currentBuffer) return;

  for (const [key, entry] of liveModels) {
    if (key === sdkModel) continue;
    const buffer = modelHeapBuffer(entry.sdkModel);
    if (!buffer || buffer !== currentBuffer || buffer.byteLength === 0) {
      rebindLive2DCoreViews(entry.userModel, entry.sdkModel);
    }
  }
}

/**
 * Reconcile active models even if a subsequent `loadModel()` threw after growing Core's heap.
 */
export function syncLive2DCoreModelsAfterFailure(): void {
  const core = cubismCore();
  if (!core?.Parameters || liveModels.size === 0) return;

  let currentBuffer: ArrayBufferLike | undefined;
  for (const entry of liveModels.values()) {
    const coreModel = entry.sdkModel._model;
    const ptr = coreModel?._ptr;
    if (!coreModel || typeof ptr !== "number" || ptr === 0) continue;
    const existingBuffer = modelHeapBuffer(entry.sdkModel);
    if (currentBuffer === undefined) {
      const probed = new core.Parameters(ptr);
      currentBuffer = probed.values.buffer;
      if (existingBuffer === currentBuffer && existingBuffer.byteLength > 0) return;
      rebindLive2DCoreViews(entry.userModel, entry.sdkModel, probed);
    } else if (!existingBuffer || existingBuffer !== currentBuffer || existingBuffer.byteLength === 0) {
      rebindLive2DCoreViews(entry.userModel, entry.sdkModel);
    }
  }
}

export function unregisterLive2DCoreModel(sdkModel: SdkModel | null | undefined): void {
  if (sdkModel) liveModels.delete(sdkModel);
}
