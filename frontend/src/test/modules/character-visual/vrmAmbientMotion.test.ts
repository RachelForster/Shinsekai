import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VRMHumanBoneName, type VRM } from "@pixiv/three-vrm";
import { createVrmAmbientPose } from "../../../modules/character-visual/adapters/vrm/ambientPose";
import { emptyState, type VrmControls, type VrmState } from "../../../modules/character-visual/adapters/vrm/state";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import { makeRig } from "./vrmRig";

const mockGltf = vi.hoisted(() => ({
  parseAsync: vi.fn(),
  createClip: vi.fn(),
  rotateVRM0: vi.fn(),
  deepDispose: vi.fn(),
}));

vi.mock("three", async () => {
  const actual = await vi.importActual<typeof import("three")>("three");
  class FakeWebGLRenderer {
    domElement = document.createElement("canvas");
    setPixelRatio = vi.fn();
    setClearColor = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

vi.mock("three/addons/loaders/GLTFLoader.js", () => ({
  GLTFLoader: class {
    register = vi.fn();
    parseAsync = mockGltf.parseAsync;
  },
}));

vi.mock("@pixiv/three-vrm", async () => {
  const actual = await vi.importActual<typeof import("@pixiv/three-vrm")>("@pixiv/three-vrm");
  return {
    ...actual,
    VRMLoaderPlugin: class {},
    VRMUtils: { rotateVRM0: mockGltf.rotateVRM0, deepDispose: mockGltf.deepDispose },
  };
});

vi.mock("@pixiv/three-vrm-animation", () => ({
  VRMAnimationLoaderPlugin: class {},
  createVRMAnimationClip: mockGltf.createClip,
}));

import { create } from "../../../modules/character-visual/adapters/vrm/module";

describe("VRM ambient pose helper", () => {
  it("drives chest, shoulders, weighted neck/head, and eye bones with exact zero-drift restore", () => {
    const { vrm, nodes } = makeRig([
      VRMHumanBoneName.Spine,
      VRMHumanBoneName.UpperChest,
      VRMHumanBoneName.LeftShoulder,
      VRMHumanBoneName.RightShoulder,
      VRMHumanBoneName.Neck,
      VRMHumanBoneName.Head,
      VRMHumanBoneName.LeftEye,
      VRMHumanBoneName.RightEye,
    ]);
    const pose = createVrmAmbientPose(vrm as unknown as VRM);
    expect(pose.canGaze({})).toBe(true);
    expect(pose.canGaze({ [VRMHumanBoneName.LeftEye]: [0, 0, 0, 1] })).toBe(false);
    expect(pose.canFollowHead()).toBe(true);

    const baseHead = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, -0.05, 0.02, "YXZ"));
    nodes.get(VRMHumanBoneName.Head)!.quaternion.copy(baseHead);

    for (let i = 0; i < 50; i++) {
      pose.apply({
        chestPitch: -0.01,
        chestLift: 0.8,
        head: { pitch: 0.02, yaw: 0.04, roll: 0.01 },
        gaze: { yaw: 0.06, pitch: 0.03 },
        gazeActive: true,
      });
      expect(nodes.get(VRMHumanBoneName.UpperChest)!.quaternion.x).toBeLessThan(0);
      expect(nodes.get(VRMHumanBoneName.Spine)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
      expect(nodes.get(VRMHumanBoneName.LeftShoulder)!.quaternion.z).toBeGreaterThan(0);
      expect(nodes.get(VRMHumanBoneName.RightShoulder)!.quaternion.z).toBeLessThan(0);
      expect(nodes.get(VRMHumanBoneName.Neck)!.quaternion.y).toBeGreaterThan(0);
      expect(nodes.get(VRMHumanBoneName.Head)!.quaternion.toArray()).not.toEqual(baseHead.toArray());
      expect(nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.x).toBeLessThan(0);
      expect(nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.y).toBeGreaterThan(0);
      expect(nodes.get(VRMHumanBoneName.RightEye)!.quaternion.x).toBeLessThan(0);
      pose.restore();
      expect(nodes.get(VRMHumanBoneName.UpperChest)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
      expect(nodes.get(VRMHumanBoneName.LeftShoulder)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
      expect(nodes.get(VRMHumanBoneName.Neck)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
      expect(nodes.get(VRMHumanBoneName.Head)!.quaternion.toArray()).toEqual(baseHead.toArray());
      expect(nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    }
  });

  it("falls back to chest/spine, neck-only/head-only, expression lookAt, and ignores non-finite values", () => {
    const { vrm, nodes, expressionValues, lookAt } = makeRig([VRMHumanBoneName.Spine, VRMHumanBoneName.Neck], true);
    const pose = createVrmAmbientPose(vrm as unknown as VRM);
    expect(lookAt!.autoUpdate).toBe(false);
    expect(pose.canGaze({})).toBe(true);
    expect(pose.canGaze({}, { lookLeft: 0.4 })).toBe(false);
    expect(pose.canGaze({}, { lookRight: 0.1 })).toBe(false);
    expect(pose.canGaze({}, { lookUp: 0.2 })).toBe(false);
    expect(pose.canGaze({}, { lookDown: 0.3 })).toBe(false);
    expect(pose.canGaze({}, { lookLeft: 0, happy: 0.8 })).toBe(true);
    expect(pose.canFollowHead()).toBe(true);

    pose.apply({
      chestPitch: Number.NaN,
      chestLift: Number.NaN,
      head: { pitch: Number.NaN, yaw: 0, roll: 0 },
      gaze: { yaw: 0.05, pitch: 0.02 },
      gazeActive: true,
    });
    expect(nodes.get(VRMHumanBoneName.Spine)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(lookAt!.yaw).toBeGreaterThan(15);
    // An upward gaze is a negative pitch in three-vrm.
    expect(lookAt!.pitch).toBeLessThan(-5);
    lookAt!.update();
    expect(expressionValues.lookUp).toBeGreaterThan(0.1);
    expect(expressionValues.lookDown).toBe(0);

    pose.apply({
      chestPitch: -0.01,
      chestLift: 0,
      head: { pitch: 0, yaw: 0.02, roll: 0 },
      gaze: { yaw: 0, pitch: 0 },
      gazeActive: false,
    });
    expect(lookAt!.reset).toHaveBeenCalledOnce();
    expect(nodes.get(VRMHumanBoneName.Spine)!.quaternion.x).toBeLessThan(0);
    expect(nodes.get(VRMHumanBoneName.Neck)!.quaternion.y).toBeGreaterThan(0);
    pose.restore();

    const headOnly = makeRig([VRMHumanBoneName.Head], false);
    const headOnlyPose = createVrmAmbientPose(headOnly.vrm as unknown as VRM);
    expect(headOnlyPose.canFollowHead()).toBe(true);
    expect(headOnlyPose.canGaze({})).toBe(false);

    const empty = makeRig([], false);
    const emptyPose = createVrmAmbientPose(empty.vrm as unknown as VRM);
    expect(emptyPose.canGaze({})).toBe(false);
    expect(emptyPose.canFollowHead()).toBe(false);
  });

  it("looks the same on VRM 0.x, whose bones face the other way", () => {
    const names = [
      VRMHumanBoneName.UpperChest,
      VRMHumanBoneName.LeftShoulder,
      VRMHumanBoneName.RightShoulder,
      VRMHumanBoneName.Neck,
      VRMHumanBoneName.Head,
      VRMHumanBoneName.LeftEye,
      VRMHumanBoneName.RightEye,
    ];
    const input = {
      chestPitch: -0.02,
      chestLift: 1,
      head: { pitch: -0.03, yaw: 0.04, roll: 0.02 },
      gaze: { yaw: 0.06, pitch: 0.05 },
      gazeActive: true,
    };
    const vrm1 = makeRig(names, false, "1");
    const vrm0 = makeRig(names, false, "0");
    createVrmAmbientPose(vrm1.vrm as unknown as VRM).apply(input);
    createVrmAmbientPose(vrm0.vrm as unknown as VRM).apply(input);

    // rotateVRM0 turns the whole VRM 0.x scene by half a turn, so compare the rotations as seen from the camera.
    const halfTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    for (const name of names) {
      const seen = halfTurn.clone().multiply(vrm0.nodes.get(name)!.quaternion).multiply(halfTurn.clone().invert());
      expect(seen.angleTo(vrm1.nodes.get(name)!.quaternion), name).toBeCloseTo(0, 5);
    }
    const elevation = (rig: typeof vrm0, forward: number) =>
      new THREE.Vector3(0, 0, forward).applyQuaternion(rig.nodes.get(VRMHumanBoneName.LeftEye)!.quaternion).y;
    expect(elevation(vrm1, 1)).toBeGreaterThan(0.04);
    expect(elevation(vrm0, -1)).toBeGreaterThan(0.04);
  });

  it("does not mirror the look expressions, which mean the same on both VRM versions", () => {
    for (const version of ["0", "1"] as const) {
      const { vrm, lookAt } = makeRig([VRMHumanBoneName.Head], true, version);
      createVrmAmbientPose(vrm as unknown as VRM).apply({
        chestPitch: 0,
        chestLift: 0,
        head: { pitch: 0, yaw: 0, roll: 0 },
        gaze: { yaw: 0.05, pitch: 0.02 },
        gazeActive: true,
      });
      expect(lookAt!.yaw).toBeGreaterThan(15);
      expect(lookAt!.pitch).toBeLessThan(-5);
    }
  });
});

describe("VRM adapter shared micro-motion lifecycle", () => {
  let host: HTMLDivElement;
  let frame: FrameRequestCallback;
  let nowMs: number;
  const sessions: AvatarSession<VrmState, VrmControls>[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    nowMs = 0;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    vi.spyOn(Math, "random").mockReturnValue(0.2);
    host = document.createElement("div");
    document.body.append(host);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
    );
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        frame = cb;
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

  function stepFrames(count: number, stepMs = 1000 / 60) {
    for (let i = 0; i < count; i++) {
      nowMs += stepMs;
      frame(nowMs);
    }
  }

  it("drives breathing, speech head, gaze, and contextual blinks while restoring bones each frame", async () => {
    const { vrm, nodes, expressionValues } = makeRig([
      VRMHumanBoneName.Chest,
      VRMHumanBoneName.Neck,
      VRMHumanBoneName.Head,
      VRMHumanBoneName.LeftEye,
      VRMHumanBoneName.RightEye,
    ]);
    let observedChestX = 0;
    let observedHeadY = 0;
    let observedEyeY = 0;
    let observedBlink = 0;
    vrm.update.mockImplementation(() => {
      observedChestX = Math.min(observedChestX, nodes.get(VRMHumanBoneName.Chest)!.quaternion.x);
      observedHeadY = Math.max(observedHeadY, Math.abs(nodes.get(VRMHumanBoneName.Head)!.quaternion.y));
      observedEyeY = Math.max(observedEyeY, Math.abs(nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.y));
      observedBlink = Math.max(observedBlink, expressionValues.blink);
    });
    mockGltf.parseAsync.mockResolvedValue({ scene: vrm.scene, userData: { vrm } });

    const session = await create(
      { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);
    const saved = emptyState();
    await session.apply(saved, "restore", new AbortController().signal);

    session.setAttention!("thinking");
    stepFrames(90);
    expect(observedChestX).toBeLessThan(-0.001);
    expect(observedEyeY).toBeGreaterThan(0.01);
    expect(observedHeadY).toBeGreaterThan(0.001);
    expect(nodes.get(VRMHumanBoneName.Chest)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(nodes.get(VRMHumanBoneName.Head)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);

    session.setAttention!("responding");
    session.setSpeechLevel!(0.9);
    session.notifySpeechEvent!("started");
    stepFrames(40);
    expect(observedBlink).toBeGreaterThan(0.9);
    expect(session.readState()).toEqual(saved);
  });

  it("suspends ambient motions during VRMA playback, edit mode, and reduced-motion preference", async () => {
    const preference = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => preference),
    );
    const { vrm, nodes } = makeRig([
      VRMHumanBoneName.Chest,
      VRMHumanBoneName.Head,
      VRMHumanBoneName.LeftEye,
      VRMHumanBoneName.RightEye,
    ]);
    const clip = new THREE.AnimationClip("wave", 1, [
      new THREE.NumberKeyframeTrack("head.position[x]", [0, 1], [0, 1]),
    ]);
    mockGltf.parseAsync.mockImplementation(async () => ({
      scene: vrm.scene,
      userData: { vrm, vrmAnimations: [{}] },
    }));
    mockGltf.createClip.mockReturnValue(clip);

    let eyeMoved = false;
    let chestMoved = false;
    vrm.update.mockImplementation(() => {
      if (nodes.get(VRMHumanBoneName.LeftEye)!.quaternion.y !== 0) eyeMoved = true;
      if (nodes.get(VRMHumanBoneName.Chest)!.quaternion.x !== 0) chestMoved = true;
    });

    const session = await create(
      { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);
    await session.apply({ ...emptyState(), motion: "wave.vrma" }, "play", new AbortController().signal);
    session.setAttention!("thinking");
    session.setSpeechLevel!(1);
    eyeMoved = chestMoved = false;
    stepFrames(20);
    expect(eyeMoved).toBe(false);
    expect(chestMoved).toBe(false);

    stepFrames(70);
    expect(chestMoved).toBe(true);

    await session.apply(emptyState(), "edit", new AbortController().signal);
    eyeMoved = chestMoved = false;
    stepFrames(40);
    expect(eyeMoved).toBe(false);
    expect(chestMoved).toBe(false);

    preference.matches = true;
    await session.apply(emptyState(), "restore", new AbortController().signal);
    session.setAttention!("thinking");
    eyeMoved = chestMoved = false;
    stepFrames(60);
    expect(eyeMoved).toBe(false);
    expect(chestMoved).toBe(false);
  });

  it("reports the VRM version of the model to the editor", async () => {
    for (const version of ["0", "1"] as const) {
      const { vrm } = makeRig([VRMHumanBoneName.Head], false, version);
      mockGltf.parseAsync.mockResolvedValue({ scene: vrm.scene, userData: { vrm } });
      const session = await create(
        { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
        new AbortController().signal,
      );
      sessions.push(session);
      expect(session.controls.metaVersion).toBe(version);
    }
  });

  it("keeps the eyes closed during blinks after an animation that ends with closed eyes", async () => {
    const { vrm, expressionObjs } = makeRig([VRMHumanBoneName.Head]);
    const clip = new THREE.AnimationClip("sleep", 0.5, [
      new THREE.NumberKeyframeTrack("blinkExpression.weight", [0, 0.5], [0, 1]),
    ]);
    mockGltf.parseAsync.mockImplementation(async () => ({ scene: vrm.scene, userData: { vrm, vrmAnimations: [{}] } }));
    mockGltf.createClip.mockReturnValue(clip);
    const session = await create(
      { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);

    for (const mode of ["play", "restore"] as const) {
      await session.apply({ ...emptyState(), motion: "sleep.vrma" }, mode, new AbortController().signal);
      stepFrames(60);
      expect(expressionObjs.blink.weight).toBe(1);

      vrm.expressionManager.setValue.mockClear();
      let mostOpen = 1;
      vrm.update.mockImplementation(() => {
        mostOpen = Math.min(mostOpen, expressionObjs.blink.weight);
      });
      stepFrames(600);
      expect(vrm.expressionManager.setValue).toHaveBeenCalledWith("blink", expect.any(Number));
      expect(mostOpen).toBe(1);
    }
  });

  it("preserves saved directional look expressions on expression-lookAt rigs across restore and stage play", async () => {
    const { vrm, expressionValues, lookAt } = makeRig(
      [VRMHumanBoneName.Chest, VRMHumanBoneName.Neck, VRMHumanBoneName.Head],
      true,
    );
    let observedLookMotion = 0;
    let observedSavedLookLeft = 1;
    let observedSavedLookRight = 1;
    vrm.update.mockImplementation(() => {
      lookAt?.update();
      observedLookMotion = Math.max(
        observedLookMotion,
        expressionValues.lookLeft,
        expressionValues.lookRight,
        expressionValues.lookUp,
        expressionValues.lookDown,
      );
      observedSavedLookLeft = Math.min(observedSavedLookLeft, expressionValues.lookLeft);
      observedSavedLookRight = Math.min(observedSavedLookRight, expressionValues.lookRight);
    });
    mockGltf.parseAsync.mockResolvedValue({ scene: vrm.scene, userData: { vrm } });

    const session = await create(
      { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);

    // Cold restore with a saved directional look expression keeps it intact on every frame.
    const savedRestore = { ...emptyState(), expressions: { lookLeft: 0.7 } };
    await session.apply(savedRestore, "restore", new AbortController().signal);
    observedSavedLookLeft = expressionValues.lookLeft;
    session.setAttention!("thinking");
    stepFrames(90);
    expect(observedSavedLookLeft).toBeCloseTo(0.7);
    expect(expressionValues.lookLeft).toBeCloseTo(0.7);
    expect(session.readState()).toEqual(savedRestore);

    // Neutral/zero directional expressions with an unrelated expression still permit transient lookAt gaze.
    const neutralLook = { ...emptyState(), expressions: { lookLeft: 0, happy: 0.5 } };
    await session.apply(neutralLook, "play", new AbortController().signal);
    observedLookMotion = 0;
    session.setAttention!("idle");
    session.setAttention!("thinking");
    stepFrames(90);
    expect(observedLookMotion).toBeGreaterThan(0.1);
    expect(expressionValues.happy).toBeCloseTo(0.5);
    expect(expressionValues.lookLeft).toBe(0);
    expect(expressionValues.lookRight).toBe(0);

    // Switching from active transient gaze to a saved directional look expression in stage play preserves it.
    const savedPlay = { ...emptyState(), expressions: { lookRight: 0.6 } };
    await session.apply(savedPlay, "play", new AbortController().signal);
    observedSavedLookRight = expressionValues.lookRight;
    session.setAttention!("idle");
    session.setAttention!("thinking");
    stepFrames(90);
    expect(observedSavedLookRight).toBeCloseTo(0.6);
    expect(expressionValues.lookRight).toBeCloseTo(0.6);
    expect(lookAt!.reset).not.toHaveBeenCalled();
    expect(session.readState()).toEqual(savedPlay);
  });

  it("drives 5-vowel visemes, folds missing vowels into aa, and honors custom mouth overrides", async () => {
    const { vrm, expressionValues } = makeRig([VRMHumanBoneName.Head]);
    delete expressionValues.ee;
    mockGltf.parseAsync.mockResolvedValue({ scene: vrm.scene, userData: { vrm } });

    const session = await create(
      { element: host, modelUrl: "/avatar.vrm", assetUrl: (p) => `/${p}`, reportError: vi.fn() },
      new AbortController().signal,
    );
    sessions.push(session);
    await session.apply(emptyState(), "restore", new AbortController().signal);

    // Missing `ee` folds into `aa`, while `oh` drives its own expression cleanly.
    session.setMouthVisemes!({ aa: 0.2, ih: 0, ou: 0, ee: 0.3, oh: 0.4 });
    stepFrames(1);
    expect(expressionValues.aa).toBeCloseTo(0.5);
    expect(expressionValues.oh).toBeCloseTo(0.4);
    expect(expressionValues.ih).toBe(0);

    // Explicit custom mouthExpression disables 5-vowel split and uses scalar setMouthOpen.
    await session.apply({ ...emptyState(), mouthExpression: "customMouth" }, "restore", new AbortController().signal);
    session.setMouthOpen(0.7);
    stepFrames(1);
    expect(expressionValues.customMouth).toBeCloseTo(0.7);
    expect(expressionValues.oh).toBe(0);

    // Dropping mouthExpression clears stored visemes so switching back does not resurrect stale weights.
    await session.apply({ ...emptyState(), mouthExpression: "" }, "restore", new AbortController().signal);
    expect(session.capabilities.mouth).toBe(false);
    await session.apply(emptyState(), "restore", new AbortController().signal);
    stepFrames(1);
    expect(expressionValues.aa).toBe(0);
    expect(expressionValues.oh).toBe(0);

    // Edit mode clears active visemes.
    session.setMouthVisemes!({ aa: 0.2, ih: 0, ou: 0, ee: 0.3, oh: 0.4 });
    await session.apply(emptyState(), "edit", new AbortController().signal);
    stepFrames(1);
    expect(expressionValues.aa).toBe(0);
    expect(expressionValues.oh).toBe(0);
  });
});
