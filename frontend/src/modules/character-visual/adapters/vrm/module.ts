import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, VRMHumanBoneName, type VRM } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from "@pixiv/three-vrm-animation";
import type { AvatarAttention, AvatarMount, AvatarSession, ApplyMode, MouthVisemes } from "../../contracts";
import { BlinkMotion, type BlinkCue } from "../../blinkMotion";
import { BreathingMotion } from "../../breathingMotion";
import { GazeMotion } from "../../gazeMotion";
import { MOUTH_VISEME_KEYS, NEUTRAL_MOUTH_VISEMES, clampMouthVisemes, hasActiveVisemes } from "../../mouthVisemes";
import { TalkingHeadMotion } from "../../talkingHeadMotion";
import { createVrmAmbientPose } from "./ambientPose";
import {
  blinkExpressions,
  emptyState,
  lookAtExpressions,
  pairedBlink,
  parseState,
  type VrmState,
  type VrmControls,
} from "./state";
import { createMotionPlayer } from "./motion";
export { Editor } from "./VrmEditor";

export async function create(mount: AvatarMount, signal: AbortSignal): Promise<AvatarSession<VrmState, VrmControls>> {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(1, 2, 3);
  scene.add(light);
  let vrm: VRM | undefined;
  let disposed = false,
    frame = 0,
    mouth = 0;
  let visemes: MouthVisemes = { ...NEUTRAL_MOUTH_VISEMES };
  let state = emptyState(),
    mode: ApplyMode = "restore",
    attention: AvatarAttention = "idle";
  const talkingHead = new TalkingHeadMotion();
  const breathing = new BreathingMotion();
  const gaze = new GazeMotion();
  const blink = new BlinkMotion();
  let ambientPose: ReturnType<typeof createVrmAmbientPose> | undefined;
  let motions: ReturnType<typeof createMotionPlayer> | undefined;
  const clips = new Map<string, THREE.AnimationClip>();
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    ambientPose?.restore();
    motions?.dispose();
    if (vrm) {
      VRMUtils.deepDispose(vrm.scene);
    }
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    signal.removeEventListener("abort", dispose);
  };
  signal.addEventListener("abort", dispose, { once: true });
  const load = async (url: string, abort: AbortSignal) => {
    const response = await fetch(url, { signal: abort });
    if (!response.ok) throw new Error(`Model request failed: ${response.status}`);
    const buffer = await response.arrayBuffer();
    abort.throwIfAborted();
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((path) => {
      if (/^(blob:|data:)/.test(path)) return path;
      return mount.assetUrl(path);
    });
    const loader = new GLTFLoader(manager);
    loader.register((parser) => new VRMLoaderPlugin(parser));
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    const parsed = await loader.parseAsync(buffer, "");
    if (abort.aborted) {
      VRMUtils.deepDispose(parsed.scene);
      abort.throwIfAborted();
    }
    return parsed;
  };
  try {
    const gltf = await load(mount.modelUrl, signal);
    vrm = gltf.userData.vrm as VRM;
    if (!vrm) {
      VRMUtils.deepDispose(gltf.scene);
      throw new Error("This file is not a VRM model");
    }
    if (disposed || signal.aborted) {
      VRMUtils.deepDispose(vrm.scene);
      throw new DOMException("Cancelled", "AbortError");
    }
    VRMUtils.rotateVRM0(vrm);
    scene.add(vrm.scene);
    const expressions = Object.keys(vrm.expressionManager?.expressionMap ?? {});
    const splitBlink = expressions.includes("blinkLeft") && expressions.includes("blinkRight");
    const defaultBlink = expressions.includes("blink") ? "blink" : splitBlink ? pairedBlink : "";
    const defaultMouth = expressions.includes("aa") ? "aa" : "";
    const visemeExpressions = MOUTH_VISEME_KEYS.filter((name) => expressions.includes(name));
    const capabilities = {
      mouth: Boolean(defaultMouth),
      blink: Boolean(defaultBlink),
      motion: true,
      sampling: "single" as const,
    };
    let mouthBinding = defaultMouth;
    let blinkBindings = defaultBlink === pairedBlink ? blinkExpressions.slice(1) : defaultBlink ? [defaultBlink] : [];
    const bones = Object.values(VRMHumanBoneName).filter((name) => vrm!.humanoid.getNormalizedBoneNode(name));
    const controls: VrmControls = { expressions, bones, metaVersion: vrm.meta.metaVersion };
    const basePose = vrm.humanoid.getNormalizedPose();
    motions = createMotionPlayer(
      vrm.scene,
      bones.map((name) => vrm!.humanoid.getNormalizedBoneNode(name)!),
      expressions.map((name) => vrm!.expressionManager!.getExpression(name)!),
    );
    const bounds = new THREE.Box3().setFromObject(vrm.scene);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const eyeNodes = [VRMHumanBoneName.LeftEye, VRMHumanBoneName.RightEye]
      .map((name) => vrm!.humanoid.getRawBoneNode(name)?.getWorldPosition(new THREE.Vector3()))
      .filter((point): point is THREE.Vector3 => Boolean(point));
    const eyeLevel = eyeNodes.length
      ? eyeNodes.reduce((sum, point) => sum + point.y, 0) / eyeNodes.length
      : bounds.min.y + size.y * 0.9;
    const focus = new THREE.Vector3(center.x, eyeLevel, center.z);
    const corners = [bounds.min.x, bounds.max.x].flatMap((x) =>
      [bounds.min.y, bounds.max.y].flatMap((y) => [bounds.min.z, bounds.max.z].map((z) => new THREE.Vector3(x, y, z))),
    );
    const distance = Math.max(1, size.length() * 2);
    camera.near = 0.001;
    camera.far = distance * 4;
    let aspect = 1;
    const frameCamera = () => {
      const { yaw, pitch, zoom, panX, panY } = state.camera;
      camera.position.copy(
        new THREE.Vector3()
          .setFromSphericalCoords(distance, THREE.MathUtils.degToRad(90 - pitch), THREE.MathUtils.degToRad(yaw))
          .add(focus),
      );
      camera.lookAt(focus);
      camera.updateMatrixWorld();
      const projected = corners.map((point) => point.clone().applyMatrix4(camera.matrixWorldInverse));
      const xs = projected.map((point) => point.x);
      const ys = projected.map((point) => point.y);
      const left = Math.min(...xs),
        right = Math.max(...xs),
        bottom = Math.min(...ys),
        top = Math.max(...ys);
      const halfHeight = (Math.max((top - bottom) / 2, (right - left) / (2 * aspect), 0.05) * 1.1) / zoom;
      const x = (left + right) / (2 * zoom) + panX * size.y;
      const y = (top + bottom) / (2 * zoom) + panY * size.y;
      camera.left = x - halfHeight * aspect;
      camera.right = x + halfHeight * aspect;
      camera.bottom = y - halfHeight;
      camera.top = y + halfHeight;
      camera.updateProjectionMatrix();
      light.position.copy(camera.position);
      light.target.position.copy(focus);
      light.target.updateMatrixWorld();
    };
    frameCamera();
    const fit = (width: number, height: number) => {
      if (disposed || width <= 0 || height <= 0) return;
      renderer.setSize(width, height);
      aspect = width / height;
      frameCamera();
    };
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    ambientPose = createVrmAmbientPose(vrm);
    const cueBlink = (cue: BlinkCue, now = performance.now()) => {
      if (
        !disposed &&
        mode !== "edit" &&
        !reduceMotion?.matches &&
        !motions?.playing &&
        blinkBindings.length > 0 &&
        blinkBindings.every((name) => !state.expressions[name])
      )
        blink.request(cue, now);
    };
    mount.element.append(renderer.domElement);
    const clock = new THREE.Clock();
    const tick = () => {
      if (disposed || !vrm) return;
      const now = performance.now();
      const dt = Math.min(clock.getDelta(), 0.05);
      motions!.update(dt);
      const em = vrm.expressionManager;
      const ambientMotion = mode !== "edit" && !reduceMotion?.matches && !motions!.playing;
      const breath = breathing.sample(dt, ambientMotion);
      const speech = talkingHead.sample(dt, ambientMotion);
      const gazeActive = ambientMotion && ambientPose!.canGaze(state.bones, state.expressions);
      const gazeSample = gaze.sample(dt, gazeActive, ambientPose!.canFollowHead());
      if (gazeSample.blink) cueBlink("gaze-shift", now);
      const blinkEnabled =
        mode !== "edit" &&
        !motions!.playing &&
        blinkBindings.length > 0 &&
        blinkBindings.every((name) => !state.expressions[name]);
      const closure = blink.sample(now, blinkEnabled, !reduceMotion?.matches);
      try {
        if (mode !== "edit") {
          const visemesActive =
            hasActiveVisemes(visemes) &&
            Boolean(mouthBinding) &&
            mouthBinding === defaultMouth &&
            visemeExpressions.length >= 2;
          if (mouthBinding && (!motions!.playing || mouth > 0 || visemesActive)) {
            if (visemesActive) {
              let overflow = 0;
              for (const key of MOUTH_VISEME_KEYS) {
                if (!visemeExpressions.includes(key)) overflow += visemes[key];
              }
              for (const key of visemeExpressions) {
                const weight = Math.min(1, key === mouthBinding ? visemes[key] + overflow : visemes[key]);
                if (weight > 0) em?.setValue(key, Math.max(state.expressions[key] ?? 0, weight));
              }
            } else {
              em?.setValue(mouthBinding, Math.max(state.expressions[mouthBinding] ?? 0, mouth));
            }
          }
          // A finished animation may hold the eyes closed, so a blink only ever closes them further.
          if (blinkEnabled && closure > 0)
            blinkBindings.forEach((name) => em?.setValue(name, Math.max(em.getValue(name) ?? 0, closure)));
        }
        ambientPose!.apply({
          chestPitch: breath.chestPitch,
          chestLift: breath.chestLift,
          head: {
            pitch: speech.pitch + breath.head.pitch - gazeSample.head.pitch,
            yaw: speech.yaw + breath.head.yaw + gazeSample.head.yaw,
            roll: speech.roll + breath.head.roll + gazeSample.head.roll,
          },
          gaze: gazeSample,
          gazeActive,
          resetLookAt: !motions!.playing && lookAtExpressions.every((name) => !(state.expressions[name] > 0)),
        });
        vrm.update(mode === "edit" ? 0 : dt);
        renderer.render(scene, camera);
      } finally {
        ambientPose!.restore();
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return {
      capabilities,
      controls,
      motionPlayback: "queued" as const,
      async apply(value, nextMode, abort, options) {
        abort.throwIfAborted();
        const next = parseState(value);
        const nextMouth = next.mouthExpression ?? defaultMouth;
        const nextBlink = next.blinkExpression ?? defaultBlink;
        if (nextMouth && !expressions.includes(nextMouth)) throw new Error(`Unknown expression: ${nextMouth}`);
        if (nextBlink && !(nextBlink === pairedBlink ? splitBlink : expressions.includes(nextBlink)))
          throw new Error(`Unknown expression: ${nextBlink}`);
        for (const name of Object.keys(next.expressions))
          if (!expressions.includes(name)) throw new Error(`Unknown expression: ${name}`);
        for (const name of Object.keys(next.bones))
          if (!bones.includes(name as VRMHumanBoneName)) throw new Error(`Unknown bone: ${name}`);
        const queued = nextMode === "play" && !options?.restartMotion && !reduceMotion?.matches;
        const loadSignal = queued ? signal : abort;
        const prepare = async () => {
          let clip = clips.get(next.motion);
          if (!next.motion || clip) return clip;
          const data = await load(mount.assetUrl(next.motion), loadSignal);
          try {
            const animation = data.userData.vrmAnimations?.[0];
            if (!animation) throw new Error("Missing VRMA animation");
            clip = createVRMAnimationClip(animation, vrm!);
            if (!clip.tracks.length) throw new Error("VRMA has no tracks matching this model");
          } finally {
            VRMUtils.deepDispose(data.scene);
          }
          loadSignal.throwIfAborted();
          if (disposed) return;
          if (clips.size >= 8) clips.delete(clips.keys().next().value!);
          clips.set(next.motion, clip);
          return clip;
        };
        await motions!.apply(
          prepare(),
          nextMode,
          () => {
            vrm!.humanoid.setNormalizedPose(basePose);
            expressions.forEach((name) => vrm!.expressionManager?.setValue(name, next.expressions[name] ?? 0));
            for (const [name, q] of Object.entries(next.bones))
              vrm!.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName)!.quaternion.fromArray(q);
          },
          () => {
            state = next;
            mode = nextMode;
            mouthBinding = nextMouth;
            blinkBindings = nextBlink === pairedBlink ? blinkExpressions.slice(1) : nextBlink ? [nextBlink] : [];
            capabilities.mouth = Boolean(nextMouth);
            capabilities.blink = blinkBindings.length > 0;
            if (nextMode === "edit" || !nextMouth) {
              mouth = 0;
              visemes = { ...NEUTRAL_MOUTH_VISEMES };
            }
            if (nextMode === "edit") talkingHead.reset();
            frameCamera();
          },
          options?.restartMotion,
          reduceMotion?.matches,
        );
      },
      readState: () => structuredClone(state),
      stopMotion: () => motions!.stop(),
      setMouthOpen: (value) => {
        mouth = Number.isFinite(value) ? THREE.MathUtils.clamp(value, 0, 1) : 0;
      },
      setMouthVisemes: (value) => {
        if (!disposed) visemes = clampMouthVisemes(value);
      },
      setSpeechLevel: (value) => {
        if (!disposed) {
          talkingHead.setLevel(value);
          gaze.setSpeechLevel(value);
        }
      },
      setAttention: (value) => {
        if (!disposed && attention !== value) {
          if (value === "responding") cueBlink("reply-start");
          else if (attention === "responding" && value === "idle") cueBlink("sentence-end");
          attention = value;
          gaze.setAttention(value);
        }
      },
      notifySpeechEvent: (event) => {
        cueBlink(event === "started" ? "reply-start" : "sentence-end");
      },
      resize: fit,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
