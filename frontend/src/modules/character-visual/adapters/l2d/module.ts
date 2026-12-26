import type { ApplyMode, AvatarAttention, AvatarMount, AvatarSession, MouthVisemes } from "../../contracts";
import { BlinkMotion, type BlinkCue } from "../../blinkMotion";
import { BreathingMotion } from "../../breathingMotion";
import { GazeMotion } from "../../gazeMotion";
import { NEUTRAL_MOUTH_VISEMES, clampMouthVisemes, hasActiveVisemes } from "../../mouthVisemes";
import { loadSdk, type SdkModel, type SdkMotion, type SdkParameterId } from "./sdk";
import { createMotionEffects } from "./motionEffects";
import { ParameterTransition } from "../../parameterTransition";
import { TalkingHeadMotion } from "../../talkingHeadMotion";
import { avatarRenderSize } from "../../renderSize";
import { createL2DAmbientPose } from "./ambientPose";
import { resolveClippingConfiguration } from "./clipping";
import { registerLive2DCoreModel, syncLive2DCoreModelsAfterFailure, unregisterLive2DCoreModel } from "./coreHeapSync";
import { suggestL2dDefaultStates } from "./defaultStates";
import { L2DIdleMotion } from "./idleMotion";
import {
  EMPTY_PHYSICS_ROUTING,
  applyRoutedAuthoredParameters,
  parseL2DPhysicsRouting,
  planAuthoredPhysics,
  type L2DPhysicsRouting,
} from "./physics";
import { neutralState, packagePath, parseState, validateControls, type L2DControls, type L2DState } from "./state";
export { Editor } from "./Editor";

type Expression = { Parameters: Array<{ Id: string; Value: number; Blend?: string }> };
let activeModels = 0;

export async function create(mount: AvatarMount, signal: AbortSignal): Promise<AvatarSession<L2DState, L2DControls>> {
  const sdk = await loadSdk(signal, mount.runtimeAssetUrl);
  sdk.initialize();
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true });
  if (!gl) throw new Error("Live2D requires WebGL");
  const model = sdk.createModel();
  ++activeModels;
  const textures: WebGLTexture[] = [];
  const motions = new Map<string, SdkMotion>();
  const expressions = new Map<string, Expression>();
  let frame = 0,
    disposed = false,
    generation = 0;
  let current = neutralState();
  const transition = new ParameterTransition();
  const talkingHead = new TalkingHeadMotion();
  const breathing = new BreathingMotion();
  const idleMotion = new L2DIdleMotion();
  const gaze = new GazeMotion();
  const blink = new BlinkMotion();
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let registeredSdkModel: SdkModel | null = null;
  let hasAppliedState = false;
  let mode: ApplyMode = "restore";
  let attention: AvatarAttention = "idle";
  let mouth = 0,
    visemes: MouthVisemes = { ...NEUTRAL_MOUTH_VISEMES },
    mouthFormAuthored = false,
    lastTime = 0,
    hasFrame = false;
  let authoredParameters = new Set<string>();
  let releasingParameters = new Set<string>();
  let motionParameters = new Set<string>();
  const requests = new AbortController();
  const cancel = () => requests.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    ++generation;
    requests.abort();
    signal.removeEventListener("abort", cancel);
    cancelAnimationFrame(frame);
    canvas.removeEventListener("webglcontextlost", contextLost);
    unregisterLive2DCoreModel(registeredSdkModel);
    registeredSdkModel = null;
    model.release();
    for (const motion of motions.values()) motion.release();
    motions.clear();
    for (const texture of textures) gl.deleteTexture(texture);
    sdk.releaseContext(gl, --activeModels === 0);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  };
  const contextLost = (event: Event) => {
    event.preventDefault();
    if (!disposed) {
      dispose();
      mount.reportError(new Error("Live2D WebGL context lost; reload model"));
    }
  };
  const bytes = async (url: string, abort = requests.signal) => {
    const response = await fetch(url, { signal: abort });
    if (!response.ok) throw new Error(`Live2D resource request failed: ${response.status}`);
    const result = await response.arrayBuffer();
    abort.throwIfAborted();
    if (disposed) throw new Error("Live2D instance disposed");
    return result;
  };
  const assetBytes = (path: string, abort?: AbortSignal) => bytes(mount.assetUrl(packagePath(path)), abort);
  try {
    const entry = await bytes(mount.modelUrl);
    const definition = JSON.parse(new TextDecoder().decode(entry)) as {
      FileReferences: {
        Moc: string;
        Textures: string[];
        Physics?: string;
        Pose?: string;
        Expressions?: Array<{ File: string }>;
        Motions?: Record<string, Array<{ File: string }>>;
      };
      Groups?: unknown;
    };
    const refs = definition.FileReferences;
    const mocBytes = await assetBytes(refs.Moc);
    try {
      model.loadModel(mocBytes, true);
    } catch (error) {
      syncLive2DCoreModelsAfterFailure();
      throw error;
    }
    const sdkModel = model.getModel();
    if (!sdkModel) {
      syncLive2DCoreModelsAfterFailure();
      throw new Error("Invalid or incompatible Live2D moc3 model");
    }
    registeredSdkModel = sdkModel;
    registerLive2DCoreModel(model, sdkModel);
    const handles = new Map<string, SdkParameterId>();
    const controls: L2DControls = {
      parameters: Array.from({ length: sdkModel.getParameterCount() }, (_, index) => {
        const handle = sdkModel.getParameterId(index);
        const id = handle.getString().s;
        handles.set(id, handle);
        return {
          id,
          min: sdkModel.getParameterMinimumValue(index),
          max: sdkModel.getParameterMaximumValue(index),
          default: sdkModel.getParameterDefaultValue(index),
        };
      }),
      expressions: (refs.Expressions ?? []).map((item) => packagePath(item.File)),
      motions: Object.values(refs.Motions ?? {})
        .flat()
        .map((item) => packagePath(item.File)),
    };
    const indexes = new Map(controls.parameters.map((parameter, index) => [parameter.id, index]));
    const effects = createMotionEffects(definition.Groups, handles);
    const standard = (ids: readonly string[]) => ids.filter((id) => indexes.has(id));
    const declaredLips = effects.lips;
    const lips = declaredLips.length ? declaredLips : standard(["ParamMouthOpenY"]);
    const declaredEyes = effects.eyes;
    const eyes = declaredEyes.length ? declaredEyes : standard(["ParamEyeLOpen", "ParamEyeROpen"]);
    const mouthFormIndex = indexes.get("ParamMouthForm");
    const clock = () => (hasFrame ? Math.max(lastTime, performance.now()) : performance.now());
    const cueBlink = (cue: BlinkCue, now = clock()) => {
      if (!disposed && mode !== "edit" && !reducedMotion?.matches && eyes.some((id) => !motionParameters.has(id)))
        blink.request(cue, now);
    };
    const parts = Array.from({ length: sdkModel.getPartCount() }, (_, i) => sdkModel.getPartOpacityByIndex(i));
    let physicsRouting: L2DPhysicsRouting = EMPTY_PHYSICS_ROUTING;
    if (refs.Physics) {
      const data = await assetBytes(refs.Physics);
      model.loadPhysics(data, data.byteLength);
      physicsRouting = parseL2DPhysicsRouting(data, controls, indexes, [...lips, ...eyes]);
    }
    const ambientPose = createL2DAmbientPose(controls, indexes, physicsRouting);
    const lipIdSet = new Set(lips);
    const lipTargets = lips.map((id) => {
      const driver = physicsRouting.resolveDriver(id);
      if (driver && driver.sign === 1 && driver.min === 0 && driver.max > 0 && !lipIdSet.has(driver.id)) {
        return { logicalId: id, id: driver.id, index: driver.index, max: driver.max };
      }
      const index = indexes.get(id)!;
      return { logicalId: id, id, index, max: controls.parameters[index].max };
    });
    const mouthFormDriver = mouthFormIndex !== undefined ? physicsRouting.resolveDriver("ParamMouthForm") : undefined;
    const mouthFormTarget = mouthFormDriver
      ? {
          id: mouthFormDriver.id,
          index: mouthFormDriver.index,
          min: mouthFormDriver.min,
          max: mouthFormDriver.max,
          sign: mouthFormDriver.sign,
        }
      : mouthFormIndex !== undefined
        ? {
            id: "ParamMouthForm",
            index: mouthFormIndex,
            min: controls.parameters[mouthFormIndex].min,
            max: controls.parameters[mouthFormIndex].max,
            sign: 1 as const,
          }
        : undefined;
    if (refs.Pose) {
      const data = await assetBytes(refs.Pose);
      model.loadPose(data, data.byteLength);
    }
    for (const path of controls.expressions) {
      const data = JSON.parse(new TextDecoder().decode(await assetBytes(path))) as Expression;
      for (const parameter of data.Parameters ?? []) {
        if (
          !indexes.has(parameter.Id) ||
          !Number.isFinite(parameter.Value) ||
          !["Add", "Multiply", "Overwrite"].includes(parameter.Blend ?? "Add")
        )
          throw new Error(`Invalid expression parameter: ${parameter.Id}`);
      }
      expressions.set(path, data);
    }
    const clipping = resolveClippingConfiguration(sdkModel);
    model.createRenderer(clipping.maskBufferCount);
    const renderer = model.getRenderer();
    if (clipping.highPrecision) renderer.useHighPrecisionMask(true);
    renderer.startUp(gl);
    renderer.setIsPremultipliedAlpha(true);
    for (let index = 0; index < refs.Textures.length; index++) {
      const image = await createImageBitmap(new Blob([await assetBytes(refs.Textures[index])]), {
        premultiplyAlpha: "premultiply",
      });
      try {
        requests.signal.throwIfAborted();
        const texture = gl.createTexture();
        if (!texture) throw new Error("Could not allocate Live2D texture");
        textures.push(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        renderer.bindTexture(index, texture);
      } finally {
        image.close();
      }
    }
    signal.throwIfAborted();
    mount.element.append(canvas);
    canvas.addEventListener("webglcontextlost", contextLost);
    const reset = (resetParts = true) => {
      controls.parameters.forEach((parameter, index) => sdkModel.setParameterValueByIndex(index, parameter.default));
      if (resetParts) parts.forEach((opacity, index) => sdkModel.setPartOpacityByIndex(index, opacity));
    };
    const update = (time: number) => {
      if (disposed) return;
      try {
        const dt = Math.min(0.05, Math.max(0, (time - (hasFrame ? lastTime : time)) / 1000));
        lastTime = time;
        hasFrame = true;
        reset(false);
        if (mode !== "edit") {
          model.animate(dt);
          if (model.motionFinished()) motionParameters.clear();
        }
        for (const [id, value] of Object.entries(current.parameters))
          sdkModel.setParameterValueByIndex(indexes.get(id)!, value);
        for (const path of current.expressions)
          for (const parameter of expressions.get(path)!.Parameters ?? []) {
            const index = indexes.get(parameter.Id)!;
            const base = sdkModel.getParameterValueByIndex(index);
            sdkModel.setParameterValueByIndex(
              index,
              parameter.Blend === "Overwrite"
                ? parameter.Value
                : parameter.Blend === "Multiply"
                  ? base * parameter.Value
                  : base + parameter.Value,
            );
          }
        const target = controls.parameters.map((_, index) => sdkModel.getParameterValueByIndex(index));
        const sampled = transition.sample(target, time);
        sampled.forEach((value, index) => sdkModel.setParameterValueByIndex(index, value));
        if (!transition.active && releasingParameters.size > 0) releasingParameters.clear();
        const ambientMotion = mode !== "edit" && !reducedMotion?.matches;
        const speech = talkingHead.sample(dt, ambientMotion);
        const breath = breathing.sample(dt, ambientMotion);
        const gazeSample = gaze.sample(
          dt,
          ambientMotion && ambientPose.canGaze(motionParameters),
          ambientPose.canFollowHead(motionParameters),
        );
        const idle = idleMotion.sample(dt, ambientMotion, {
          breathLift: breath.chestLift,
          attention,
          speechHead: speech,
          gazeHead: gazeSample.head,
        });
        if (gazeSample.blink) cueBlink("gaze-shift", time);
        const freeEyes = eyes.filter((id) => !motionParameters.has(id));
        const closure = blink.sample(time, mode !== "edit" && freeEyes.length > 0, !reducedMotion?.matches);
        if (mode !== "edit") {
          const authoredPlan = planAuthoredPhysics(
            physicsRouting,
            controls,
            indexes,
            authoredParameters,
            releasingParameters,
            motionParameters,
          );
          applyRoutedAuthoredParameters(sdkModel, sampled, authoredPlan);
          ambientPose.apply(sdkModel, motionParameters, {
            head: {
              yaw: idle.head.yaw + breath.head.yaw,
              pitch: idle.head.pitch + breath.head.pitch,
              roll: idle.head.roll + breath.head.roll,
            },
            body: idle.body,
            breathLift: breath.chestLift,
            gaze: gazeSample,
          });
          if (closure > 0) {
            const openness = 1 - closure;
            for (const id of freeEyes) {
              const index = indexes.get(id)!;
              sdkModel.setParameterValueByIndex(index, sdkModel.getParameterValueByIndex(index) * openness);
            }
          }
          const visemesActive = hasActiveVisemes(visemes);
          const visemeOpen = visemesActive
            ? Math.min(1, visemes.aa + visemes.oh * 0.8 + visemes.ee * 0.7 + visemes.ih * 0.5 + visemes.ou * 0.5)
            : 0;
          const mouthOpen = Math.max(mouth, visemeOpen);
          for (const lip of lipTargets) {
            if (lip.id !== lip.logicalId && (motionParameters.has(lip.logicalId) || motionParameters.has(lip.id))) {
              continue;
            }
            sdkModel.setParameterValueByIndex(
              lip.index,
              Math.max(sdkModel.getParameterValueByIndex(lip.index), mouthOpen * lip.max),
            );
          }
          if (
            visemesActive &&
            mouthFormTarget !== undefined &&
            !mouthFormAuthored &&
            !motionParameters.has("ParamMouthForm") &&
            !motionParameters.has(mouthFormTarget.id)
          ) {
            const shape =
              (visemes.ih + visemes.ee - (visemes.ou + visemes.oh)) *
              0.35 *
              ((mouthFormTarget.max - mouthFormTarget.min) / 2) *
              mouthFormTarget.sign;
            const nextForm = sdkModel.getParameterValueByIndex(mouthFormTarget.index) + shape;
            sdkModel.setParameterValueByIndex(
              mouthFormTarget.index,
              Math.max(mouthFormTarget.min, Math.min(mouthFormTarget.max, nextForm)),
            );
          }
          const preserved = authoredPlan.preserveAfterPhysics.map(
            (index) => [index, sdkModel.getParameterValueByIndex(index)] as const,
          );
          model.physics(dt);
          for (const [index, value] of preserved) sdkModel.setParameterValueByIndex(index, value);
        }
        model.pose(mode === "edit" ? 0 : dt);
        sdkModel.update();
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const matrix = sdk.createMatrix();
        const aspect = canvas.width / Math.max(1, canvas.height);
        const modelAspect = sdkModel.getCanvasWidth() / sdkModel.getCanvasHeight();
        const fit = Math.min(1, aspect / modelAspect) * 0.95;
        matrix.scale(fit / aspect, fit);
        matrix.multiplyByMatrix(model.getModelMatrix());
        renderer.setMvpMatrix(matrix);
        renderer.setRenderState(null, [0, 0, canvas.width, canvas.height]);
        renderer.drawModel();
        frame = requestAnimationFrame(update);
      } catch (error) {
        dispose();
        mount.reportError(error instanceof Error ? error : new Error(String(error)));
      }
    };
    frame = requestAnimationFrame(update);
    return {
      capabilities: {
        mouth: lips.length > 0,
        blink: eyes.length > 0,
        motion: controls.motions.length > 0,
        sampling: "none",
      },
      controls,
      async apply(value, nextMode, abort) {
        abort.throwIfAborted();
        const request = ++generation;
        const next = parseState(value);
        validateControls(next, controls);
        let motion: SdkMotion | undefined;
        let drivenParameters = new Set<string>();
        if (nextMode === "play" && next.motion) {
          const data = await assetBytes(next.motion, abort);
          const metadata = JSON.parse(new TextDecoder().decode(data)) as {
            Curves?: Array<{ Target: string; Id: string }>;
          };
          drivenParameters = new Set(
            (metadata.Curves ?? []).filter((curve) => curve.Target === "Parameter").map((curve) => curve.Id),
          );
          if ((metadata.Curves ?? []).some((curve) => curve.Target === "Model" && curve.Id === "EyeBlink"))
            effects.eyes.forEach((id) => drivenParameters.add(id));
          abort.throwIfAborted();
          if (request !== generation || disposed) return;
          motion = motions.get(next.motion);
          if (!motion) {
            const loadedMotion = model.loadMotion(data, data.byteLength, next.motion);
            if (!loadedMotion) throw new Error("Invalid Live2D motion");
            effects.bind(loadedMotion);
            motion = loadedMotion;
            motions.set(next.motion, motion);
          }
        }
        abort.throwIfAborted();
        if (request !== generation || disposed) return;
        const now = performance.now();
        const animate = nextMode === "play" && hasAppliedState;
        const animateTransition = animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        transition.start(animateTransition, now);
        model.resetMotion();
        // Do not reset part opacity while changing expression: pose owns its fade.
        if (!animate) reset();
        current = structuredClone(next);
        const nextAuthored = new Set<string>(Object.keys(current.parameters));
        for (const path of current.expressions) {
          for (const parameter of expressions.get(path)?.Parameters ?? []) nextAuthored.add(parameter.Id);
        }
        releasingParameters = animateTransition
          ? new Set([...authoredParameters, ...releasingParameters].filter((id) => !nextAuthored.has(id)))
          : new Set();
        authoredParameters = nextAuthored;
        mouthFormAuthored =
          authoredParameters.has("ParamMouthForm") ||
          (mouthFormTarget !== undefined && authoredParameters.has(mouthFormTarget.id));
        mode = nextMode;
        motionParameters = drivenParameters;
        if (mode === "edit") {
          mouth = 0;
          visemes = { ...NEUTRAL_MOUTH_VISEMES };
          talkingHead.reset();
        }
        hasAppliedState = true;
        if (motion) model.play(motion);
      },
      readState: () => structuredClone(current),
      suggestDefaultStates: () => suggestL2dDefaultStates(controls),
      setMouthOpen(value) {
        if (!disposed) mouth = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      },
      setMouthVisemes(value) {
        if (!disposed) visemes = clampMouthVisemes(value);
      },
      setSpeechLevel(value) {
        if (!disposed) {
          talkingHead.setLevel(value);
          gaze.setSpeechLevel(value);
        }
      },
      setAttention(value) {
        if (!disposed && attention !== value) {
          if (value === "responding") cueBlink("reply-start");
          else if (attention === "responding" && value === "idle") cueBlink("sentence-end");
          attention = value;
          gaze.setAttention(value);
        }
      },
      notifySpeechEvent(event) {
        cueBlink(event === "started" ? "reply-start" : "sentence-end");
      },
      resize(width, height) {
        if (disposed) return;
        const pixels = avatarRenderSize(width, height, window.devicePixelRatio);
        canvas.width = pixels.width;
        canvas.height = pixels.height;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
