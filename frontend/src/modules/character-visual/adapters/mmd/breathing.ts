import { Space } from "@babylonjs/core/Maths/math.axis";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

/** Animate the upper torso without scaling the mesh or driving breast physics bones. */
export function createBreathingPose(
  bones: readonly IMmdRuntimeBone[],
  metadata: readonly { name: string; englishName: string }[],
) {
  const normalize = (name: string) =>
    name
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "");
  const find = (names: string[]) =>
    bones.find((bone, index) =>
      Boolean(
        bone.flag & PmxObject.Bone.Flag.IsRotatable &&
        !(bone.flag & PmxObject.Bone.Flag.HasAxisLimit) &&
        [bone.name, metadata[index]?.englishName ?? ""].some((name) => names.includes(normalize(name))),
      ),
    );
  // Prefer the chest joint over the lower spine, regardless of PMX bone order.
  const chest =
    find(["上半身2", "上半身２", "upperbody2", "chest", "upperchest", "胸腔"]) ??
    find(["上半身", "upperbody", "spine"]);
  // Pitch alone moves mostly in depth and is nearly invisible in the default
  // front orthographic view. A small lift follows the same inhale/exhale wave.
  const head = find(["頭", "head", "头", "頭部", "头部"]);
  let torsoHeight = 0;
  let ancestor = head;
  while (ancestor && ancestor !== chest) {
    torsoHeight += Math.max(0, ancestor.linkedBone.getRestMatrix().m[13]);
    ancestor = ancestor.parentBone ?? undefined;
  }
  const liftDistance = chest && ancestor === chest ? torsoHeight * 0.02 : 0;
  const base = Quaternion.Identity();
  const basePosition = Vector3.Zero();
  const delta = Quaternion.Identity();
  const result = Quaternion.Identity();
  let applied = false;
  const restore = () => {
    if (!applied || !chest) return;
    chest.linkedBone.setRotationQuaternion(base, Space.LOCAL);
    chest.linkedBone.position.copyFrom(basePosition);
    applied = false;
  };
  return {
    apply(pitch: number, lift = 0) {
      restore();
      if (!chest || !Number.isFinite(pitch) || !Number.isFinite(lift) || (!pitch && !lift)) return;
      base.copyFrom(chest.linkedBone.rotationQuaternion);
      basePosition.copyFrom(chest.linkedBone.position);
      Quaternion.RotationYawPitchRollToRef(0, pitch, 0, delta);
      base.multiplyToRef(delta, result);
      chest.linkedBone.setRotationQuaternion(result, Space.LOCAL);
      chest.linkedBone.position.y += Math.max(0, Math.min(1, lift)) * liftDistance;
      applied = true;
    },
    restore,
  };
}
