import * as THREE from "three";
import { vi } from "vitest";
import type { VRMHumanBoneName } from "@pixiv/three-vrm";

/** A bare VRM: bones and expressions as scene nodes, without a mesh to skin or a file to load. */
export function makeRig(boneNames: VRMHumanBoneName[], withLookAt = false, metaVersion: "0" | "1" = "1") {
  const scene = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.6, 0.3));
  mesh.position.set(0, 0.8, 0);
  scene.add(mesh);
  const nodes = new Map<VRMHumanBoneName, THREE.Object3D>();
  for (const name of boneNames) {
    const node = new THREE.Object3D();
    node.name = name;
    scene.add(node);
    nodes.set(name, node);
  }
  const expressionValues: Record<string, number> = {
    aa: 0,
    ih: 0,
    ou: 0,
    ee: 0,
    oh: 0,
    blink: 0,
    customMouth: 0,
    lookLeft: 0,
    lookRight: 0,
    lookUp: 0,
    lookDown: 0,
    happy: 0,
  };
  // Scene nodes with a weight, like three-vrm's own expressions, so that animation clips can drive them.
  const expressionObjs = Object.fromEntries(
    Object.keys(expressionValues).map((name) => [
      name,
      Object.assign(new THREE.Object3D(), { name: `${name}Expression`, weight: 0 }),
    ]),
  );
  scene.add(...Object.values(expressionObjs));
  const expressionManager = {
    expressionMap: expressionValues,
    getExpression: (name: string) => expressionObjs[name],
    getValue: (name: string) => expressionObjs[name]?.weight ?? null,
    setValue: vi.fn((name: string, value: number) => {
      expressionValues[name] = value;
      expressionObjs[name].weight = value;
    }),
  };
  const lookAt = withLookAt
    ? (() => {
        let yaw = 0;
        let pitch = 0;
        let needsUpdate = true;
        return {
          autoUpdate: true,
          get yaw() {
            return yaw;
          },
          set yaw(value: number) {
            yaw = value;
            needsUpdate = true;
          },
          get pitch() {
            return pitch;
          },
          set pitch(value: number) {
            pitch = value;
            needsUpdate = true;
          },
          reset: vi.fn(() => {
            yaw = 0;
            pitch = 0;
            needsUpdate = true;
          }),
          update() {
            if (!needsUpdate) return;
            needsUpdate = false;
            expressionManager.setValue("lookLeft", yaw > 0 ? Math.min(1, yaw / 30) : 0);
            expressionManager.setValue("lookRight", yaw < 0 ? Math.min(1, -yaw / 30) : 0);
            expressionManager.setValue("lookUp", pitch < 0 ? Math.min(1, -pitch / 30) : 0);
            expressionManager.setValue("lookDown", pitch > 0 ? Math.min(1, pitch / 30) : 0);
          },
        };
      })()
    : null;
  const vrm = {
    meta: { metaVersion },
    scene,
    humanoid: {
      getNormalizedBoneNode: (name: VRMHumanBoneName) => nodes.get(name) ?? null,
      getRawBoneNode: (name: VRMHumanBoneName) => nodes.get(name) ?? null,
      getNormalizedPose: () => ({}),
      setNormalizedPose: vi.fn(() => {
        for (const node of nodes.values()) node.quaternion.identity();
      }),
    },
    expressionManager,
    lookAt,
    update: vi.fn(() => {
      lookAt?.update();
    }),
  };
  return { vrm, nodes, expressionObjs, expressionValues, lookAt };
}
