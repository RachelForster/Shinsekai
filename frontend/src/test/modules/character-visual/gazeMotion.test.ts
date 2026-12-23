import { describe, expect, it } from "vitest";
import { GazeMotion } from "../../../modules/character-visual/gazeMotion";

const neutral = { yaw: 0, pitch: 0, head: { yaw: 0, pitch: 0, roll: 0 }, blink: false };
const radians = Math.PI / 180;
const advance = (motion: GazeMotion, seconds: number, fps = 60) => {
  let result = neutral;
  for (let i = 0; i < Math.round(seconds * fps); i++) result = motion.sample(1 / fps);
  return result;
};

describe("shared conversational gaze motion", () => {
  it("lets the eyes lead the head in both directions while keeping the intended gaze stable", () => {
    const motion = new GazeMotion(() => 0.2);
    motion.setAttention("thinking");
    const early = advance(motion, 0.55);
    expect(Math.abs(early.yaw)).toBeGreaterThan(0.02);
    expect(early.head.yaw).toBe(0);
    const following = advance(motion, 0.5);
    expect(Math.abs(following.head.yaw)).toBeGreaterThan(0.01);
    const held = advance(motion, 1);
    expect(following.yaw + following.head.yaw).toBeCloseTo(held.yaw + held.head.yaw, 4);
    motion.setAttention("responding");
    const returnedEyes = advance(motion, 0.16);
    expect(Math.abs(returnedEyes.head.yaw)).toBeGreaterThan(0.01);
    expect(Math.abs(returnedEyes.yaw + returnedEyes.head.yaw)).toBeLessThan(0.01);
    expect(Math.sign(returnedEyes.yaw)).not.toBe(Math.sign(returnedEyes.head.yaw));
    const returnedHead = advance(motion, 1.5);
    expect(Math.abs(returnedHead.head.yaw)).toBeLessThan(0.0001);
  });

  it("keeps small glances eye-only and lets authored head poses retain the whole gaze offset", () => {
    const small = new GazeMotion(() => 0.2);
    const sample = advance(small, 3.5);
    expect(Math.abs(sample.yaw)).toBeGreaterThan(0.01);
    expect(sample.head).toEqual(neutral.head);
    const held = new GazeMotion(() => 0.2);
    held.setAttention("thinking");
    let result = neutral;
    for (let i = 0; i < 90; i++) result = held.sample(1 / 60, true, false);
    expect(Math.abs(result.yaw)).toBeGreaterThan(3 * radians);
    expect(result.head).toEqual(neutral.head);
  });

  it("requests a blink on meaningful target changes, without repeating during a held look", () => {
    const motion = new GazeMotion(() => 0.2);
    motion.setAttention("thinking");
    const samples = Array.from({ length: 240 }, () => motion.sample(1 / 60));
    expect(samples.filter((sample) => sample.blink)).toHaveLength(2);
  });

  it("holds small idle glances with quiet intervals and independent direction/timing", () => {
    const motion = new GazeMotion(() => 0.2);
    expect(advance(motion, 2)).toEqual(neutral);
    const samples = Array.from({ length: 900 }, () => motion.sample(1 / 60));
    expect(samples.some((p) => p.yaw < -0.015)).toBe(true);
    expect(samples.slice(200).some((p) => Math.abs(p.yaw) < 0.0001)).toBe(true);
    for (let i = 1; i < samples.length; i++) {
      expect(Math.abs(samples[i].yaw)).toBeLessThanOrEqual(1.8 * radians);
      expect(Math.abs(samples[i].pitch)).toBeLessThanOrEqual(0.7 * radians);
      expect(Math.abs(samples[i].yaw - samples[i - 1].yaw)).toBeLessThan(0.006);
    }
    expect(advance(new GazeMotion(() => 0.2), 3.5).yaw).toBeLessThan(0);
    expect(advance(new GazeMotion(() => 0.8), 3.5)).toEqual(neutral);
  });

  it("acknowledges first, holds one thought, and looks back even during a long wait", () => {
    const motion = new GazeMotion(() => 0.2);
    motion.setAttention("thinking");
    expect(advance(motion, 0.4)).toEqual(neutral);
    const thought = advance(motion, 0.6);
    expect(Math.abs(thought.yaw + thought.head.yaw)).toBeGreaterThan(3 * radians);
    motion.setAttention("thinking");
    const returned = advance(motion, 3);
    expect(Math.abs(returned.yaw + returned.head.yaw)).toBeLessThan(0.0001);
    expect(Math.abs(advance(motion, 20).yaw)).toBeLessThan(0.0001);
  });

  it.each(["idle", "responding"] as const)("returns smoothly on %s and prioritizes speech pauses", (attention) => {
    const motion = new GazeMotion(() => 0.2);
    motion.setAttention("thinking");
    const before = advance(motion, 1);
    motion.setAttention(attention);
    const first = motion.sample(1 / 60);
    expect(Math.abs(first.yaw)).toBeLessThan(Math.abs(before.yaw));
    expect(Math.abs(first.yaw)).toBeGreaterThan(0);
    const returned = advance(motion, 0.7);
    expect(Math.abs(returned.yaw + returned.head.yaw)).toBeLessThan(0.0001);
    motion.setAttention("thinking");
    advance(motion, 2);
    motion.setSpeechLevel(0.5);
    advance(motion, 0.5);
    motion.setSpeechLevel(0);
    const speech = advance(motion, 0.2);
    expect(Math.abs(speech.yaw + speech.head.yaw)).toBeLessThan(0.0001);
  });

  it("pauses for editing/reduced motion and uses elapsed time across frame rates", () => {
    const sample = (fps: number) => {
      const motion = new GazeMotion(() => 0.2);
      motion.setAttention("thinking");
      return advance(motion, 2, fps);
    };
    expect(sample(30).yaw).toBeCloseTo(sample(120).yaw, 6);
    const motion = new GazeMotion(() => 0.2);
    motion.setAttention("thinking");
    advance(motion, 1);
    expect(motion.sample(0.05, false)).toEqual(neutral);
    expect(advance(motion, 0.3)).toEqual(neutral);
    const resumed = advance(motion, 0.7);
    expect(Math.abs(resumed.yaw)).toBeGreaterThan(0.02);
    expect(Math.abs(resumed.head.yaw)).toBeGreaterThan(0.01);
    for (const dt of [NaN, Infinity, -1, 0]) expect(new GazeMotion().sample(dt)).toEqual(neutral);
  });
});
