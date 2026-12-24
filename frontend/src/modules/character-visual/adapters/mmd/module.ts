import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { RegisterMmdOutlineRenderer } from "babylon-mmd/esm/Loader/mmdOutlineRenderer.pure";
import { MmdStandardMaterialBuilder } from "babylon-mmd/esm/Loader/mmdStandardMaterialBuilder";
import { PmxReader } from "babylon-mmd/esm/Loader/Parser/pmxReader";
import { RegisterPmxLoader } from "babylon-mmd/esm/Loader/pmxLoader.pure";
import { MmdRuntime } from "babylon-mmd/esm/Runtime/mmdRuntime";
import { MmdStandardMaterialProxy } from "babylon-mmd/esm/Runtime/mmdStandardMaterialProxy";

import type { ApplyMode, AvatarAttention, AvatarMount, AvatarSession, MouthVisemes } from "../../contracts";
import { BlinkMotion, type BlinkCue } from "../../blinkMotion";
import { BreathingMotion } from "../../breathingMotion";
import { GazeMotion } from "../../gazeMotion";
import {
  MOUTH_VISEME_KEYS,
  NEUTRAL_MOUTH_VISEMES,
  clampMouthVisemes,
  hasActiveVisemes,
  smoothMouthVisemes,
} from "../../mouthVisemes";
import { ParameterTransition } from "../../parameterTransition";
import { TalkingHeadMotion } from "../../talkingHeadMotion";
import { avatarRenderSize } from "../../renderSize";
import { createBreathingPose } from "./breathing";
import { BreezeMotion, createBreezePose } from "./breeze";
import { createHeadPose } from "./headPose";
import { createGazePose } from "./gaze";
import { createView } from "./view";
import { loadMotion, MmdMotionPlayer } from "./motion";
import { createRestingPose } from "./restingPose";
import {
  detectBindings,
  detectVisemeBindings,
  neutralState,
  parseState,
  validateControls,
  type MmdControls,
  type MmdState,
} from "./state";
export { Editor } from "./Editor";

function packagePath(raw: string): string {
  const path = raw.replaceAll("\\", "/");
  if (
    !path ||
    path.startsWith("/") ||
    /[:?#%\x00-\x1f]/.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error(`Unsafe PMX texture path: ${raw}`);
  return path;
}

function textureType(path: string): string {
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  return (
    { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".bmp": "image/bmp", ".tga": "image/x-tga" }[
      extension
    ] ?? "application/octet-stream"
  );
}

function bundledFile(path: string, bytes: ArrayBuffer): File {
  const file = new File([bytes], path.split("/").at(-1)!, { type: textureType(path) });
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

export async function create(mount: AvatarMount, signal: AbortSignal): Promise<AvatarSession<MmdState, MmdControls>> {
  RegisterPmxLoader();
  RegisterMmdOutlineRenderer();
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  mount.element.append(canvas);
  // The desktop chat window is created with `transparent(true)`: layered
  // WebView2 windows only composite WebGL content correctly when the drawing
  // buffer is premultiplied. Straight alpha renders invisibly there.
  const engine = new Engine(canvas, true, { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  const scene = new Scene(engine);
  // The host owns window dragging; the editor controls the camera via state.
  // Babylon's default pointerdown cancellation suppresses the host's mousedown.
  scene.detachControl();
  scene.clearColor = new Color4(0, 0, 0, 0);
  let runtime: MmdRuntime | undefined;
  let disposed = false;
  const requests = new AbortController();
  const cancel = () => requests.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    requests.abort();
    signal.removeEventListener("abort", cancel);
    engine.stopRenderLoop();
    runtime?.dispose(scene);
    scene.dispose();
    engine.dispose();
    canvas.remove();
  };
  const bytes = async (url: string) => {
    const response = await fetch(url, { signal: requests.signal });
    if (!response.ok) throw new Error(`PMX resource request failed: ${response.status}`);
    const result = await response.arrayBuffer();
    requests.signal.throwIfAborted();
    return result;
  };
  try {
    const data = await bytes(mount.modelUrl);
    const parsed = await PmxReader.ParseAsync(data);
    requests.signal.throwIfAborted();
    const view = createView(scene, parsed);
    const texturePaths = [...new Set(parsed.textures.filter(Boolean).map(packagePath))];
    const references = await Promise.all(
      texturePaths.map(async (path) => bundledFile(path, await bytes(mount.assetUrl(path)))),
    );
    requests.signal.throwIfAborted();
    const modelName =
      new URL(mount.modelUrl, location.href).searchParams.get("model_path")?.split(/[\\/]/).at(-1) ?? "model.pmx";
    const container = await LoadAssetContainerAsync(
      new File([data], modelName, { type: "application/octet-stream" }),
      scene,
      {
        pluginExtension: ".pmx",
        pluginOptions: {
          mmdmodel: { referenceFiles: references, materialBuilder: new MmdStandardMaterialBuilder() },
        },
      },
    );
    requests.signal.throwIfAborted();
    container.addAllToScene();
    const root = container.meshes[0];
    if (!(root instanceof Mesh)) throw new Error("PMX has no root mesh");
    const modelRuntime = (runtime = new MmdRuntime(scene, null));
    const model = modelRuntime.createMmdModel(root, {
      materialProxyConstructor: MmdStandardMaterialProxy,
      buildPhysics: false,
    });
    const controls: MmdControls = {
      morphs: [
        ...new Map(
          model.morph.morphs.map((item) => [
            item.name,
            {
              name: item.name,
              englishName: parsed.morphs.find((entry) => entry.name === item.name)?.englishName ?? "",
              category: parsed.morphs.find((entry) => entry.name === item.name)?.category ?? 4,
            },
          ]),
        ).values(),
      ],
    };
    const bindings = detectBindings(controls.morphs);
    const visemeBindings = detectVisemeBindings(controls.morphs);
    const visemeKeys = MOUTH_VISEME_KEYS.filter((key) => Boolean(visemeBindings[key]));
    const breathingPose = createBreathingPose(model.runtimeBones, parsed.bones);
    const breathing = new BreathingMotion();
    const breezePose = createBreezePose(model.runtimeBones, parsed.bones, parsed.rigidBodies);
    const breeze = new BreezeMotion();
    const headPose = createHeadPose(model.runtimeBones, parsed.bones);
    const gazePose = createGazePose(model.runtimeBones, parsed.bones);
    const gaze = new GazeMotion();
    const blink = new BlinkMotion();
    const restorePose = () => {
      gazePose.restore();
      breezePose.restore();
      headPose.restore();
      breathingPose.restore();
    };
    const talkingHead = new TalkingHeadMotion();
    const motions = new MmdMotionPlayer(model, createRestingPose(model.runtimeBones, parsed.bones));
    const motionCache = new Map<string, ReturnType<MmdMotionPlayer["bind"]>>();
    let applicationSequence = 0;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let current = neutralState(bindings.mouthMorph, bindings.blinkMorph);
    const capabilities = {
      mouth: Boolean(current.mouthMorph),
      blink: Boolean(current.blinkMorph),
      motion: true,
      sampling: "none" as const,
    };
    let mode: ApplyMode = "restore";
    let attention: AvatarAttention = "idle";
    let mouth = 0;
    let smoothMouth = 0;
    let visemes: MouthVisemes = { ...NEUTRAL_MOUTH_VISEMES };
    let smoothVisemes: MouthVisemes = { ...NEUTRAL_MOUTH_VISEMES };
    let hasApplied = false;
    const transition = new ParameterTransition();
    const names = controls.morphs.map((item) => item.name);
    const cueBlink = (cue: BlinkCue, now = performance.now()) => {
      if (
        !disposed &&
        mode !== "edit" &&
        !reducedMotion?.matches &&
        current.blinkMorph &&
        !motions.controlsMorph(current.blinkMorph)
      )
        blink.request(cue, now);
    };
    const resize = (width: number, height: number) => {
      if (disposed) return;
      const pixels = avatarRenderSize(width, height, window.devicePixelRatio);
      engine.setSize(pixels.width, pixels.height);
      view.update(current.camera, pixels.width, pixels.height);
    };
    resize(mount.element.clientWidth, mount.element.clientHeight);
    // Transient rotations are inputs to MMD, not edits to its final skinning matrices.
    // Keep them through both solver stages (including after-physics bones), then
    // restore the original local pose so neither snapshots nor later frames drift.
    scene.onBeforeAnimationsObservable.add(() => {
      if (disposed) return;
      try {
        const now = performance.now();
        const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
        model.morph.resetMorphWeights();
        motions.sample(engine.getDeltaTime() / 1000);
        const values = transition.sample(
          names.map((name) => Math.max(current.morphs[name] ?? 0, model.morph.getMorphWeight(name))),
          now,
        );
        names.forEach((name, index) => model.morph.setMorphWeight(name, values[index]));
        const ambientMotion = mode !== "edit" && !reducedMotion?.matches;
        const gazeActive =
          ambientMotion &&
          gazePose.boneNames.length > 0 &&
          !motions.isAnimating &&
          !gazePose.boneNames.some((name) => motions.controlsBone(name));
        const gazeSample = gaze.sample(dt, gazeActive, headPose.boneNames.length > 0 && !motions.hasPose);
        if (gazeSample.blink) cueBlink("gaze-shift", now);
        const closure = blink.sample(
          now,
          mode !== "edit" && Boolean(current.blinkMorph) && !motions.controlsMorph(current.blinkMorph),
          !reducedMotion?.matches,
        );
        if (current.blinkMorph)
          model.morph.setMorphWeight(
            current.blinkMorph,
            Math.max(model.morph.getMorphWeight(current.blinkMorph), closure),
          );
        if (mode !== "edit") {
          smoothMouth += (mouth - smoothMouth) * Math.min(1, dt * (mouth > smoothMouth ? 18 : 10));
          smoothVisemes = smoothMouthVisemes(
            smoothVisemes,
            visemes,
            Math.min(1, dt * 18),
            Math.min(1, dt * 10),
            mouth > 0 || smoothMouth > 0.001 ? smoothMouth : 1,
          );
          const visemesActive =
            Boolean(current.mouthMorph) &&
            current.mouthMorph === bindings.mouthMorph &&
            visemeKeys.length >= 2 &&
            (hasActiveVisemes(visemes) || hasActiveVisemes(smoothVisemes));
          if (visemesActive) {
            let overflow = 0;
            for (const key of MOUTH_VISEME_KEYS) {
              if (!visemeBindings[key]) overflow += smoothVisemes[key];
            }
            for (const key of visemeKeys) {
              const morphName = visemeBindings[key]!;
              const weight = Math.min(
                1,
                morphName === current.mouthMorph ? smoothVisemes[key] + overflow : smoothVisemes[key],
              );
              if (weight > 0)
                model.morph.setMorphWeight(morphName, Math.max(model.morph.getMorphWeight(morphName), weight));
            }
          } else if (current.mouthMorph) {
            model.morph.setMorphWeight(
              current.mouthMorph,
              Math.max(model.morph.getMorphWeight(current.mouthMorph), smoothMouth),
            );
          }
        }
        const breath = breathing.sample(dt, ambientMotion && !motions.isAnimating);
        const speech = talkingHead.sample(dt, ambientMotion && !motions.hasPose);
        breathingPose.apply(breath.chestPitch, breath.chestLift);
        headPose.apply({
          pitch: speech.pitch + breath.head.pitch + gazeSample.head.pitch,
          yaw: speech.yaw + breath.head.yaw + gazeSample.head.yaw,
          roll: speech.roll + breath.head.roll,
        });
        breezePose.apply(
          breeze.sample(
            dt,
            ambientMotion,
            motions.isAnimating || breezePose.boneNames.some((name) => motions.controlsBone(name)),
          ),
        );
        if (gazeActive) gazePose.apply(gazeSample);
        modelRuntime.beforePhysics(engine.getDeltaTime());
      } catch (error) {
        restorePose();
        dispose();
        mount.reportError(error instanceof Error ? error : new Error(String(error)));
      }
    });
    scene.onBeforeRenderObservable.add(() => {
      if (disposed) return;
      try {
        modelRuntime.afterPhysics();
      } catch (error) {
        restorePose();
        dispose();
        mount.reportError(error instanceof Error ? error : new Error(String(error)));
      } finally {
        restorePose();
      }
    });
    engine.runRenderLoop(() => {
      if (!disposed) scene.render();
    });
    return {
      capabilities,
      controls,
      async apply(value, nextMode, abort) {
        const sequence = ++applicationSequence;
        abort.throwIfAborted();
        const next = parseState(value);
        validateControls(next, controls);
        let motion = null;
        if (next.motion) {
          motion = motionCache.get(next.motion) ?? null;
          if (!motion) {
            const animation = await loadMotion(scene, next.motion, await bytes(mount.assetUrl(next.motion)));
            abort.throwIfAborted();
            if (disposed || sequence !== applicationSequence) return;
            motion = motions.bind(animation);
            if (motionCache.size >= 8) motionCache.delete(motionCache.keys().next().value!);
            motionCache.set(next.motion, motion);
          }
        }
        abort.throwIfAborted();
        if (disposed || sequence !== applicationSequence) return;
        const now = performance.now();
        const smooth = nextMode === "play" && hasApplied && !reducedMotion?.matches;
        transition.start(smooth, now);
        motions.set(
          motion,
          nextMode === "play" && reducedMotion?.matches ? "restore" : nextMode,
          smooth,
          next.motionBase === "resting",
        );
        current = structuredClone(next);
        view.update(current.camera, engine.getRenderWidth(), engine.getRenderHeight());
        capabilities.mouth = Boolean(current.mouthMorph);
        capabilities.blink = Boolean(current.blinkMorph);
        mode = nextMode;
        if (mode === "edit" || !current.mouthMorph) {
          smoothMouth = mouth = 0;
          visemes = { ...NEUTRAL_MOUTH_VISEMES };
          smoothVisemes = { ...NEUTRAL_MOUTH_VISEMES };
        }
        if (mode === "edit") talkingHead.reset();
        hasApplied = true;
      },
      readState: () => structuredClone(current),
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
      resize,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
