import type { AvatarAttention } from "../../contracts";
import type { HeadRotation } from "../../talkingHeadMotion";

/** Normalized body sway offsets in [-1, 1] fractions of each Cubism body parameter's half-span. */
export interface L2DBodySway {
  x: number;
  y: number;
  z: number;
}

export interface L2DIdleMotionInput {
  breathLift: number;
  attention: AvatarAttention;
  speechHead: HeadRotation;
  gazeHead: HeadRotation;
}

export interface L2DIdleMotionSample {
  head: HeadRotation;
  body: L2DBodySway;
}

const RADIANS = Math.PI / 180;
const HEAD_HALF_SPAN_RAD = 30 * RADIANS;
const SPEECH_HEAD_GAIN = 2.4;
const GAZE_HEAD_GAIN = 2.2;
const IDLE_START_DELAY_S = 0.35;

const neutral = (): L2DIdleMotionSample => ({
  head: { yaw: 0, pitch: 0, roll: 0 },
  body: { x: 0, y: 0, z: 0 },
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Live2D-calibrated ambient head & body motion.
 *
 * Shared 3D micro-motions (`BreathingMotion`, `TalkingHeadMotion`, `GazeMotion`) are
 * tuned for subtle skeletal 3D rigs and barely register on 2D Cubism `[-30, 30]` head
 * axes while leaving `ParamBodyAngleX/Y/Z` stationary. This layer adds gentle,
 * non-repeating idle head/body sway and scales speech/gaze follow for Live2D rigs so
 * secondary hair/cloth/ribbon physics stay visibly alive without becoming erratic.
 */
export class L2DIdleMotion {
  private elapsed = 0;
  private strength = 0;
  private liveliness = 1;
  private thinkingTilt = 0;

  constructor(private readonly phase = Math.random() * Math.PI * 2) {}

  sample(deltaSeconds: number, enabled: boolean, input: L2DIdleMotionInput): L2DIdleMotionSample {
    if (!enabled) {
      this.strength = 0;
      this.liveliness = 1;
      this.thinkingTilt = 0;
      return neutral();
    }
    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(0.05, deltaSeconds)) : 0;
    this.elapsed += dt;
    const activeElapsed = Math.max(0, this.elapsed - IDLE_START_DELAY_S);
    if (activeElapsed > 0) {
      this.strength += (1 - this.strength) * (1 - Math.exp(-Math.min(dt, activeElapsed) / 0.65));
    }
    const targetLiveliness = input.attention === "responding" ? 1.2 : input.attention === "thinking" ? 0.72 : 1;
    this.liveliness += (targetLiveliness - this.liveliness) * (1 - Math.exp(-dt / 0.55));
    const targetTilt = input.attention === "thinking" ? (Math.sin(this.phase) >= 0 ? 1 : -1) * 2.6 * RADIANS : 0;
    this.thinkingTilt += (targetTilt - this.thinkingTilt) * (1 - Math.exp(-dt / 0.6));

    const ease = this.strength * this.strength;
    const t = activeElapsed;
    const p = this.phase;
    const amp = ease * this.liveliness;
    const breathCentered = Number.isFinite(input.breathLift) ? clamp(input.breathLift, 0, 1) - 0.5 : 0;

    const idleYaw = (Math.sin(t * 0.85 + p) * 0.62 + Math.sin(t * 1.46 + p * 1.7) * 0.38) * 5.6 * RADIANS * amp;
    const idlePitch =
      (Math.sin(t * 0.96 + p * 0.9) * 0.65 + Math.sin(t * 1.62 + p * 2.1) * 0.35) * 3.0 * RADIANS * amp +
      breathCentered * 2.6 * RADIANS * ease;
    const idleRoll =
      (Math.sin(t * 0.72 + p * 1.3) * 0.65 + Math.sin(t * 1.28 + p * 0.4) * 0.35) * 5.0 * RADIANS * amp +
      this.thinkingTilt * ease;

    const headYaw = idleYaw + input.speechHead.yaw * SPEECH_HEAD_GAIN + input.gazeHead.yaw * GAZE_HEAD_GAIN;
    const headPitch = idlePitch + input.speechHead.pitch * SPEECH_HEAD_GAIN + input.gazeHead.pitch * GAZE_HEAD_GAIN;
    const headRoll = idleRoll + input.speechHead.roll * SPEECH_HEAD_GAIN + input.gazeHead.roll * GAZE_HEAD_GAIN;

    const bodyWaveX = (Math.sin(t * 0.72 + p * 0.8) * 0.65 + Math.sin(t * 1.24 + p * 1.9) * 0.35) * 0.24 * amp;
    const bodyWaveY = (breathCentered * 0.28 + Math.sin(t * 0.92 + p * 1.4) * 0.1) * ease;
    const bodyWaveZ = (Math.sin(t * 0.66 + p * 1.1) * 0.65 + Math.sin(t * 1.18 + p * 2.3) * 0.35) * 0.26 * amp;

    const bodyX = clamp(bodyWaveX + (headYaw / HEAD_HALF_SPAN_RAD) * 0.36, -0.48, 0.48);
    const bodyY = clamp(bodyWaveY + (input.speechHead.pitch / HEAD_HALF_SPAN_RAD) * 0.45, -0.4, 0.4);
    const bodyZ = clamp(bodyWaveZ + (headRoll / HEAD_HALF_SPAN_RAD) * 0.34, -0.48, 0.48);

    return {
      head: { yaw: headYaw, pitch: headPitch, roll: headRoll },
      body: { x: bodyX, y: bodyY, z: bodyZ },
    };
  }
}
