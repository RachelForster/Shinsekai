import { afterEach, describe, expect, it } from "vitest";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import { MmdRuntime } from "babylon-mmd/esm/Runtime/mmdRuntime";
import type { MmdSkinnedMesh } from "babylon-mmd/esm/Runtime/mmdMesh";
import { createGazePose } from "../../../modules/character-visual/adapters/mmd/gaze";

const flag = PmxObject.Bone.Flag;
let engine: NullEngine;

function setup(names = ["頭", "両目", "左目", "右目"], eyeFlag = flag.IsRotatable | flag.HasAppendRotate) {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new Mesh("model", scene);
  const skeleton = new Skeleton("rig", "rig", scene);
  const head = new Bone(names[0], skeleton, null, Matrix.Translation(0, 10, 0));
  const controller = new Bone(names[1], skeleton, head, Matrix.Translation(0, 3, 0));
  const left = new Bone(names[2], skeleton, head, Matrix.Translation(0.5, 1, -0.5));
  const right = new Bone(names[3], skeleton, head, Matrix.Translation(-0.5, 1, -0.5));
  const bones = names.map((name, i) => ({
    name,
    englishName: "",
    parentBoneIndex: i === 0 ? -1 : 0,
    transformOrder: i,
    flag: i < 2 ? flag.IsRotatable : eyeFlag,
    appendTransform: i < 2 ? undefined : { parentIndex: 1, ratio: 0.5 },
  }));
  root.skeleton = skeleton;
  root.metadata = {
    isMmdModel: true,
    header: {},
    skeleton,
    bones,
    morphs: [],
    meshes: [root],
    materials: [],
    rigidBodies: [],
    joints: [],
  };
  const runtime = new MmdRuntime(scene, null);
  const model = runtime.createMmdModel(root as MmdSkinnedMesh, { buildPhysics: false, materialProxyConstructor: null });
  return { head, controller, left, right, bones, model, runtime };
}
afterEach(() => engine?.dispose());

describe("MMD conversational gaze", () => {
  it("aims both eye rays at the same distant point, including while facing forward", () => {
    const { left, right, bones, model } = setup();
    const gaze = createGazePose(model.runtimeBones, bones);
    for (const offset of [
      { yaw: 0, pitch: 0 },
      { yaw: 0.08, pitch: 0.04 },
    ]) {
      gaze.apply(offset);
      const targetZ = -0.5 - Math.cos(offset.yaw) * Math.cos(offset.pitch) * 40;
      const intersections = [left, right].map((bone) => {
        const origin = Matrix.Invert(bone.getAbsoluteInverseBindMatrix()).getTranslation();
        const direction = Vector3.TransformNormal(
          new Vector3(0, 0, -1),
          Matrix.FromQuaternionToRef(bone.rotationQuaternion, Matrix.Identity()),
        );
        return origin.add(direction.scale((targetZ - origin.z) / direction.z));
      });
      expect(Vector3.Distance(intersections[0], intersections[1])).toBeLessThan(0.00001);
      expect(intersections[0].x).toBeCloseTo(-Math.sin(offset.yaw) * Math.cos(offset.pitch) * 40, 5);
      gaze.restore();
    }
  });

  it.each([
    flag.IsRotatable | flag.HasAppendRotate,
    flag.IsRotatable | flag.HasAppendRotate | flag.TransformAfterPhysics,
  ])(
    "drives both eyes through MMD append solvers without doubling the controller or changing the saved pose (%s)",
    (eyeFlag) => {
      const { head, controller, left, right, bones, model, runtime } = setup(undefined, eyeFlag);
      const gaze = createGazePose(model.runtimeBones, bones);
      controller.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.2, 0.05, 0);
      const controllerPose = controller.rotationQuaternion.asArray();
      runtime.beforePhysics(16);
      runtime.afterPhysics();
      const original = Array.from(model.runtimeBones[2].worldMatrix);
      expect(gaze.boneNames).toEqual(["左目", "右目", "両目"]);
      for (let i = 0; i < 100; i++) {
        gaze.apply({ yaw: 0.05, pitch: 0.02 });
        expect(left.rotationQuaternion.y).toBeGreaterThan(0);
        expect(right.rotationQuaternion.y).toBeGreaterThan(0);
        expect(controller.rotationQuaternion.asArray()).toEqual(controllerPose);
        runtime.beforePhysics(16);
        runtime.afterPhysics();
        expect(Array.from(model.runtimeBones[2].worldMatrix)).not.toEqual(original);
        gaze.restore();
        expect(left.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
        expect(right.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
        expect(head.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
      }
      runtime.beforePhysics(16);
      runtime.afterPhysics();
      expect(Array.from(model.runtimeBones[2].worldMatrix)).toEqual(original);
    },
  );

  it("recognizes English eye names and skips incomplete pairs", () => {
    const { left, right, bones, model } = setup(["head", "eyes", "custom-left", "custom-right"]);
    bones[2].englishName = "Eye_L";
    bones[3].englishName = "Eye_R";
    const gaze = createGazePose(model.runtimeBones, bones);
    gaze.apply({ yaw: 0.03, pitch: 0 });
    expect(left.rotationQuaternion.y).toBeGreaterThan(0);
    expect(right.rotationQuaternion.y).toBeGreaterThan(0);
    gaze.restore();
    gaze.apply({ yaw: NaN, pitch: 0 });
    expect(left.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
    bones[3].englishName = "unknown";
    const missing = createGazePose(model.runtimeBones, bones);
    missing.apply({ yaw: 0.03, pitch: 0 });
    expect(missing.boneNames).toEqual([]);
    expect(left.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
  });

  it.each([0, flag.IsRotatable | flag.HasAxisLimit])("does not turn restricted eyes (%s)", (eyeFlag) => {
    const { left, right, bones, model } = setup(undefined, eyeFlag);
    const gaze = createGazePose(model.runtimeBones, bones);
    gaze.apply({ yaw: 0.03, pitch: 0.02 });
    expect(gaze.boneNames).toEqual([]);
    expect(left.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
    expect(right.rotationQuaternion.asArray()).toEqual([0, 0, 0, 1]);
  });
});
