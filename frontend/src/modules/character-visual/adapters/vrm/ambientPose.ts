import * as THREE from "three";
import { VRMHumanBoneName, type VRM } from "@pixiv/three-vrm";
import type { GazeOffset } from "../../gazeMotion";
import type { HeadRotation } from "../../talkingHeadMotion";

const SHOULDER_BREATH_RADIANS = (0.45 * Math.PI) / 180;
const EXPRESSION_LOOK_AT_SCALE = 6;

export interface VrmAmbientInput {
  chestPitch: number;
  chestLift: number;
  head: HeadRotation;
  gaze: GazeOffset;
  gazeActive: boolean;
}

type VrmAmbientTarget = {
  humanoid: Pick<VRM["humanoid"], "getNormalizedBoneNode">;
  lookAt?: Pick<NonNullable<VRM["lookAt"]>, "autoUpdate" | "yaw" | "pitch" | "reset"> | null;
};

interface SavedBone {
  node: THREE.Object3D;
  base: THREE.Quaternion;
}

/** Temporarily overlay transient breathing, speech head, and gaze rotations on normalized VRM bones. */
export function createVrmAmbientPose(vrm: VrmAmbientTarget) {
  const bone = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name);
  const chest = bone(VRMHumanBoneName.UpperChest) ?? bone(VRMHumanBoneName.Chest) ?? bone(VRMHumanBoneName.Spine);
  const leftShoulder = bone(VRMHumanBoneName.LeftShoulder);
  const rightShoulder = bone(VRMHumanBoneName.RightShoulder);
  const neck = bone(VRMHumanBoneName.Neck);
  const head = bone(VRMHumanBoneName.Head);
  const headBindings = head
    ? neck
      ? [
          { node: neck, weight: 0.25 },
          { node: head, weight: 0.75 },
        ]
      : [{ node: head, weight: 1 }]
    : neck
      ? [{ node: neck, weight: 1 }]
      : [];
  const leftEye = bone(VRMHumanBoneName.LeftEye);
  const rightEye = bone(VRMHumanBoneName.RightEye);
  const eyeBones = leftEye && rightEye && leftEye !== rightEye ? [leftEye, rightEye] : [];
  const expressionLookAt = eyeBones.length === 0 ? (vrm.lookAt ?? null) : null;
  if (expressionLookAt) expressionLookAt.autoUpdate = false;

  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const delta = new THREE.Quaternion();
  const saved: SavedBone[] = [];
  let lookAtDriven = false;

  const rotate = (node: THREE.Object3D, pitch: number, yaw: number, roll: number) => {
    if (!Number.isFinite(pitch) || !Number.isFinite(yaw) || !Number.isFinite(roll) || (!pitch && !yaw && !roll)) return;
    saved.push({ node, base: node.quaternion.clone() });
    euler.set(pitch, yaw, roll, "YXZ");
    delta.setFromEuler(euler);
    node.quaternion.multiply(delta);
  };

  const restore = () => {
    for (let i = saved.length - 1; i >= 0; i--) saved[i].node.quaternion.copy(saved[i].base);
    saved.length = 0;
  };

  return {
    canGaze(authoredBones: Readonly<Record<string, unknown>>): boolean {
      const authoredEyes = VRMHumanBoneName.LeftEye in authoredBones || VRMHumanBoneName.RightEye in authoredBones;
      return !authoredEyes && (eyeBones.length === 2 || Boolean(expressionLookAt));
    },
    canFollowHead(): boolean {
      return headBindings.length > 0;
    },
    apply(input: VrmAmbientInput) {
      restore();
      if (chest && Number.isFinite(input.chestPitch) && input.chestPitch !== 0) rotate(chest, input.chestPitch, 0, 0);
      const lift = Number.isFinite(input.chestLift) ? THREE.MathUtils.clamp(input.chestLift, 0, 1) : 0;
      if (lift > 0) {
        const shoulderAngle = lift * SHOULDER_BREATH_RADIANS;
        if (leftShoulder) rotate(leftShoulder, 0, 0, shoulderAngle);
        if (rightShoulder) rotate(rightShoulder, 0, 0, -shoulderAngle);
      }
      for (const { node, weight } of headBindings)
        rotate(node, input.head.pitch * weight, input.head.yaw * weight, input.head.roll * weight);
      if (input.gazeActive && Number.isFinite(input.gaze.yaw) && Number.isFinite(input.gaze.pitch)) {
        if (eyeBones.length === 2) {
          for (const eye of eyeBones) rotate(eye, -input.gaze.pitch, input.gaze.yaw, 0);
        } else if (expressionLookAt) {
          expressionLookAt.yaw = THREE.MathUtils.radToDeg(input.gaze.yaw) * EXPRESSION_LOOK_AT_SCALE;
          expressionLookAt.pitch = THREE.MathUtils.radToDeg(input.gaze.pitch) * EXPRESSION_LOOK_AT_SCALE;
          lookAtDriven = true;
        }
      } else if (expressionLookAt && lookAtDriven) {
        expressionLookAt.reset();
        lookAtDriven = false;
      }
    },
    restore,
  };
}
