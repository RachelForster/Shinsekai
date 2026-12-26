import type { GazeOffset } from "../../gazeMotion";
import type { HeadRotation } from "../../talkingHeadMotion";
import type { L2DBodySway } from "./idleMotion";
import type { L2DPhysicsRouting } from "./physics";
import type { SdkModel } from "./sdk";
import type { L2DControls } from "./state";

const EYE_GAZE_FULL_DEFLECTION = (12 * Math.PI) / 180;

interface BoundParameter {
  id: string;
  logicalId: string;
  index: number;
  min: number;
  max: number;
  sign: 1 | -1;
}

export interface L2DAmbientInput {
  head: HeadRotation;
  body?: L2DBodySway;
  breathLift: number;
  gaze: GazeOffset;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isMotionControlled(parameter: BoundParameter, motionParameters: ReadonlySet<string>): boolean {
  return motionParameters.has(parameter.logicalId) || motionParameters.has(parameter.id);
}

function bind(
  controls: L2DControls,
  indexes: ReadonlyMap<string, number>,
  id: string,
  physicsRouting?: L2DPhysicsRouting,
  claimedDrivers?: Set<string>,
): BoundParameter | undefined {
  const index = indexes.get(id);
  if (index === undefined) return undefined;
  const driver = physicsRouting?.resolveAmbientDriver?.(id) ?? physicsRouting?.resolveDriver(id);
  if (driver) {
    if (claimedDrivers?.has(driver.id)) return undefined;
    claimedDrivers?.add(driver.id);
    return {
      id: driver.id,
      logicalId: id,
      index: driver.index,
      min: driver.min,
      max: driver.max,
      sign: driver.sign,
    };
  }
  if (physicsRouting?.overwrittenOutputs.has(id)) return undefined;
  const parameter = controls.parameters[index];
  return { id, logicalId: id, index, min: parameter.min, max: parameter.max, sign: 1 };
}

/** Map format-agnostic ambient motion outputs onto optional standard Cubism parameters. */
export function createL2DAmbientPose(
  controls: L2DControls,
  indexes: ReadonlyMap<string, number>,
  physicsRouting?: L2DPhysicsRouting,
) {
  const claimedDrivers = new Set<string>();
  const headParameters = (["ParamAngleX", "ParamAngleY", "ParamAngleZ"] as const).flatMap((id, axis) => {
    const bound = bind(controls, indexes, id, physicsRouting, claimedDrivers);
    return bound ? [{ ...bound, axis }] : [];
  });
  const bodyParameters = (["ParamBodyAngleX", "ParamBodyAngleY", "ParamBodyAngleZ"] as const).flatMap((id, axis) => {
    const bound = bind(controls, indexes, id, physicsRouting, claimedDrivers);
    return bound ? [{ ...bound, axis }] : [];
  });
  const gazeHeadParameters = headParameters.filter(({ axis }) => axis !== 2);
  const breathParameter = bind(controls, indexes, "ParamBreath", physicsRouting, claimedDrivers);
  const eyeX = bind(controls, indexes, "ParamEyeBallX", physicsRouting, claimedDrivers);
  const eyeY = bind(controls, indexes, "ParamEyeBallY", physicsRouting, claimedDrivers);
  const eyeParameters = [eyeX, eyeY].filter((item): item is BoundParameter => Boolean(item));

  return {
    canGaze(motionParameters: ReadonlySet<string>): boolean {
      return eyeParameters.length > 0 && eyeParameters.every((item) => !isMotionControlled(item, motionParameters));
    },
    canFollowHead(motionParameters: ReadonlySet<string>): boolean {
      return (
        gazeHeadParameters.length === 2 &&
        gazeHeadParameters.every((item) => !isMotionControlled(item, motionParameters))
      );
    },
    apply(sdkModel: SdkModel, motionParameters: ReadonlySet<string>, input: L2DAmbientInput) {
      const angles = [input.head.yaw, input.head.pitch, input.head.roll];
      for (const parameter of headParameters) {
        if (isMotionControlled(parameter, motionParameters)) continue;
        const angle = angles[parameter.axis];
        if (!Number.isFinite(angle) || angle === 0) continue;
        const scale = Math.min(1, (parameter.max - parameter.min) / 60);
        const value =
          sdkModel.getParameterValueByIndex(parameter.index) + ((angle * 180 * scale) / Math.PI) * parameter.sign;
        sdkModel.setParameterValueByIndex(parameter.index, clamp(value, parameter.min, parameter.max));
      }
      if (input.body) {
        const bodyAxes = [input.body.x, input.body.y, input.body.z];
        for (const parameter of bodyParameters) {
          if (isMotionControlled(parameter, motionParameters)) continue;
          const ratio = bodyAxes[parameter.axis];
          if (!Number.isFinite(ratio) || ratio === 0) continue;
          const halfRange = (parameter.max - parameter.min) / 2;
          if (halfRange <= 0) continue;
          const value =
            sdkModel.getParameterValueByIndex(parameter.index) + clamp(ratio, -1, 1) * halfRange * parameter.sign;
          sdkModel.setParameterValueByIndex(parameter.index, clamp(value, parameter.min, parameter.max));
        }
      }
      if (breathParameter && !isMotionControlled(breathParameter, motionParameters)) {
        const lift = Number.isFinite(input.breathLift) ? clamp(input.breathLift, 0, 1) : 0;
        if (lift > 0) {
          const span = breathParameter.max - breathParameter.min;
          const value = sdkModel.getParameterValueByIndex(breathParameter.index) + lift * span * breathParameter.sign;
          sdkModel.setParameterValueByIndex(
            breathParameter.index,
            clamp(value, breathParameter.min, breathParameter.max),
          );
        }
      }
      if (
        eyeX &&
        !isMotionControlled(eyeX, motionParameters) &&
        Number.isFinite(input.gaze.yaw) &&
        input.gaze.yaw !== 0
      ) {
        const halfRange = (eyeX.max - eyeX.min) / 2;
        const value =
          sdkModel.getParameterValueByIndex(eyeX.index) +
          (input.gaze.yaw / EYE_GAZE_FULL_DEFLECTION) * halfRange * eyeX.sign;
        sdkModel.setParameterValueByIndex(eyeX.index, clamp(value, eyeX.min, eyeX.max));
      }
      if (
        eyeY &&
        !isMotionControlled(eyeY, motionParameters) &&
        Number.isFinite(input.gaze.pitch) &&
        input.gaze.pitch !== 0
      ) {
        const halfRange = (eyeY.max - eyeY.min) / 2;
        const value =
          sdkModel.getParameterValueByIndex(eyeY.index) +
          (input.gaze.pitch / EYE_GAZE_FULL_DEFLECTION) * halfRange * eyeY.sign;
        sdkModel.setParameterValueByIndex(eyeY.index, clamp(value, eyeY.min, eyeY.max));
      }
    },
  };
}
