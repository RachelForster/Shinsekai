import type { GazeOffset } from "../../gazeMotion";
import type { HeadRotation } from "../../talkingHeadMotion";
import type { SdkModel } from "./sdk";
import type { L2DControls } from "./state";

const EYE_GAZE_FULL_DEFLECTION = (12 * Math.PI) / 180;

interface BoundParameter {
  id: string;
  index: number;
  min: number;
  max: number;
}

export interface L2DAmbientInput {
  head: HeadRotation;
  breathLift: number;
  gaze: GazeOffset;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function bind(controls: L2DControls, indexes: ReadonlyMap<string, number>, id: string): BoundParameter | undefined {
  const index = indexes.get(id);
  if (index === undefined) return undefined;
  const parameter = controls.parameters[index];
  return { id, index, min: parameter.min, max: parameter.max };
}

/** Map format-agnostic ambient motion outputs onto optional standard Cubism parameters. */
export function createL2DAmbientPose(controls: L2DControls, indexes: ReadonlyMap<string, number>) {
  const headParameters = (["ParamAngleX", "ParamAngleY", "ParamAngleZ"] as const).flatMap((id, axis) => {
    const bound = bind(controls, indexes, id);
    return bound ? [{ ...bound, axis }] : [];
  });
  const gazeHeadParameters = headParameters.filter(({ axis }) => axis !== 2);
  const breathParameter = bind(controls, indexes, "ParamBreath");
  const eyeX = bind(controls, indexes, "ParamEyeBallX");
  const eyeY = bind(controls, indexes, "ParamEyeBallY");
  const eyeParameters = [eyeX, eyeY].filter((item): item is BoundParameter => Boolean(item));

  return {
    canGaze(motionParameters: ReadonlySet<string>): boolean {
      return eyeParameters.length > 0 && eyeParameters.every(({ id }) => !motionParameters.has(id));
    },
    canFollowHead(motionParameters: ReadonlySet<string>): boolean {
      return gazeHeadParameters.length === 2 && gazeHeadParameters.every(({ id }) => !motionParameters.has(id));
    },
    apply(sdkModel: SdkModel, motionParameters: ReadonlySet<string>, input: L2DAmbientInput) {
      const angles = [input.head.yaw, input.head.pitch, input.head.roll];
      for (const { id, axis, index, min, max } of headParameters) {
        if (motionParameters.has(id)) continue;
        const angle = angles[axis];
        if (!Number.isFinite(angle) || angle === 0) continue;
        const scale = Math.min(1, (max - min) / 60);
        const value = sdkModel.getParameterValueByIndex(index) + (angle * 180 * scale) / Math.PI;
        sdkModel.setParameterValueByIndex(index, clamp(value, min, max));
      }
      if (breathParameter && !motionParameters.has(breathParameter.id)) {
        const lift = Number.isFinite(input.breathLift) ? clamp(input.breathLift, 0, 1) : 0;
        if (lift > 0) {
          const span = breathParameter.max - breathParameter.min;
          const value = sdkModel.getParameterValueByIndex(breathParameter.index) + lift * span;
          sdkModel.setParameterValueByIndex(
            breathParameter.index,
            clamp(value, breathParameter.min, breathParameter.max),
          );
        }
      }
      if (eyeX && !motionParameters.has(eyeX.id) && Number.isFinite(input.gaze.yaw) && input.gaze.yaw !== 0) {
        const halfRange = (eyeX.max - eyeX.min) / 2;
        const value =
          sdkModel.getParameterValueByIndex(eyeX.index) + (input.gaze.yaw / EYE_GAZE_FULL_DEFLECTION) * halfRange;
        sdkModel.setParameterValueByIndex(eyeX.index, clamp(value, eyeX.min, eyeX.max));
      }
      if (eyeY && !motionParameters.has(eyeY.id) && Number.isFinite(input.gaze.pitch) && input.gaze.pitch !== 0) {
        const halfRange = (eyeY.max - eyeY.min) / 2;
        const value =
          sdkModel.getParameterValueByIndex(eyeY.index) + (input.gaze.pitch / EYE_GAZE_FULL_DEFLECTION) * halfRange;
        sdkModel.setParameterValueByIndex(eyeY.index, clamp(value, eyeY.min, eyeY.max));
      }
    },
  };
}
