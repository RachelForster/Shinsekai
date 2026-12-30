import { describe, expect, it } from "vitest";
import { BreathingMotion } from "../../../modules/character-visual/breathingMotion";

const neutral = { chestPitch: 0, chestLift: 0, head: { pitch: 0, yaw: 0, roll: 0 } };
const radians = Math.PI / 180;

describe("shared natural breathing motion", () => {
  it("breathes without speech, gently and continuously through several cycles", () => {
    const motion = new BreathingMotion(0);
    let previous = neutral;
    const samples = Array.from({ length: 1200 }, () => motion.sample(1 / 60));
    for (const sample of samples) {
      expect(Math.abs(sample.chestPitch)).toBeLessThanOrEqual(0.6 * radians);
      expect(sample.chestLift).toBeGreaterThanOrEqual(0);
      expect(sample.chestLift).toBeLessThanOrEqual(1);
      expect(Math.abs(sample.head.pitch)).toBeLessThanOrEqual(0.24 * radians);
      expect(Math.abs(sample.head.roll)).toBeLessThanOrEqual(0.04 * radians);
      expect(sample.head.yaw).toBe(0);
      expect(Math.abs(sample.chestPitch - previous.chestPitch)).toBeLessThan(0.0004);
      previous = sample;
    }
    const settled = samples.slice(300);
    expect(Math.min(...settled.map((sample) => sample.chestPitch))).toBeLessThan(-0.008);
    expect(Math.max(...settled.map((sample) => sample.chestPitch))).toBeGreaterThan(-0.0001);
    expect(settled.some((sample) => sample.head.pitch > 0.003)).toBe(true);
  });

  it("keeps the same rhythm at different frame rates and varies between instances", () => {
    const sample = (fps: number, phase = 1) => {
      const motion = new BreathingMotion(phase);
      let result = neutral;
      for (let i = 0; i < fps * 8; i++) result = motion.sample(1 / fps);
      return result;
    };
    const a = sample(30);
    const b = sample(120);
    expect(a.chestPitch).toBeCloseTo(b.chestPitch, 10);
    expect(a.head.pitch).toBeCloseTo(b.head.pitch, 10);
    expect(a.head.roll).toBeCloseTo(b.head.roll, 10);
    expect(sample(60, 2)).not.toEqual(b);
  });

  it("pauses immediately for editing/actions/reduced motion and resumes gently", () => {
    const motion = new BreathingMotion(1);
    for (let i = 0; i < 60; i++) motion.sample(1 / 60);
    expect(motion.sample(0.05, false)).toEqual(neutral);
    const resumed = motion.sample(1 / 60);
    expect(Math.abs(resumed.chestPitch)).toBeLessThan(0.0003);
    expect(Math.abs(resumed.head.pitch)).toBeLessThan(0.0001);
    expect(new BreathingMotion(1).sample(30)).toEqual(new BreathingMotion(1).sample(0.05));
    for (const dt of [NaN, Infinity, -1, 0]) expect(new BreathingMotion(1).sample(dt)).toEqual(neutral);
  });
});
