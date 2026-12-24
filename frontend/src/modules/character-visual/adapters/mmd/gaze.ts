import { Space } from "@babylonjs/core/Maths/math.axis";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { GazeOffset } from "../../gazeMotion";

type EyeMetadata = Pick<PmxObject.Bone, "englishName" | "appendTransform">;
const normalize = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "");

/** Aim both eyes at one distant point; leave their shared append controller untouched. */
export function createGazePose(bones: readonly IMmdRuntimeBone[], metadata: readonly EyeMetadata[]) {
  const find = (names: string[]) =>
    bones.findIndex((bone, index) =>
      Boolean(
        bone.flag & PmxObject.Bone.Flag.IsRotatable &&
        !(bone.flag & PmxObject.Bone.Flag.HasAxisLimit) &&
        [bone.name, metadata[index]?.englishName ?? ""].some((name) => names.includes(normalize(name))),
      ),
    );
  const left = find(["左目", "lefteye", "eyel", "eye.l"]);
  const right = find(["右目", "righteye", "eyer", "eye.r"]);
  // Missing/restricted pairs cannot safely make a coordinated glance.
  const indices = left >= 0 && right >= 0 && left !== right ? [left, right] : [];
  const protectedIndices = new Set<number>(indices);
  for (const index of indices) {
    let parent = index;
    const visited = new Set<number>();
    while (!visited.has(parent) && bones[parent]?.flag & PmxObject.Bone.Flag.HasAppendRotate) {
      visited.add(parent);
      const append = metadata[parent]?.appendTransform;
      if (!append || !append.ratio || !bones[append.parentIndex]) break;
      parent = append.parentIndex;
      protectedIndices.add(parent);
    }
  }
  const bindings = indices.map((index) => ({
    bone: bones[index],
    base: Quaternion.Identity(),
    delta: Quaternion.Identity(),
    result: Quaternion.Identity(),
    inverseRest: bones[index].linkedBone.getAbsoluteInverseBindMatrix().clone(),
    position: Matrix.Invert(bones[index].linkedBone.getAbsoluteInverseBindMatrix()).getTranslation(),
  }));
  const center = bindings.length ? bindings[0].position.add(bindings[1].position).scale(0.5) : Vector3.Zero();
  const distance = bindings.length
    ? Math.max(0.001, Vector3.Distance(bindings[0].position, bindings[1].position)) * 40
    : 1;
  const target = Vector3.Zero();
  let applied = false;
  const restore = () => {
    if (!applied) return;
    for (const { bone, base } of bindings) bone.linkedBone.setRotationQuaternion(base, Space.LOCAL);
    applied = false;
  };
  return {
    boneNames: [...protectedIndices].map((index) => bones[index].name),
    apply({ yaw, pitch }: GazeOffset) {
      restore();
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
      target.set(
        center.x - Math.sin(yaw) * Math.cos(pitch) * distance,
        center.y + Math.sin(pitch) * distance,
        center.z - Math.cos(yaw) * Math.cos(pitch) * distance,
      );
      for (const { bone, base, delta, result, position, inverseRest } of bindings) {
        const direction = Vector3.TransformNormal(target.subtract(position), inverseRest);
        base.copyFrom(bone.linkedBone.rotationQuaternion);
        Quaternion.RotationYawPitchRollToRef(
          Math.atan2(-direction.x, -direction.z),
          Math.atan2(direction.y, Math.hypot(direction.x, direction.z)),
          0,
          delta,
        );
        base.multiplyToRef(delta, result);
        bone.linkedBone.setRotationQuaternion(result, Space.LOCAL);
      }
      applied = true;
    },
    restore,
  };
}
