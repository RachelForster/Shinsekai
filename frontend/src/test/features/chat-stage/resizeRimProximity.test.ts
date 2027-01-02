import { describe, expect, it } from "vitest";

import {
  computeCornerProximity,
  RESIZE_RIM_ACTIVATION_RADIUS_PX,
  RESIZE_RIM_OUTSIDE_MARGIN_PX,
  RESIZE_RIM_PEAK_RADIUS_PX,
} from "../../../features/chat-stage/components/resizeRimProximity";

const sampleRect = { left: 100, top: 200, width: 800, height: 120 };
const sampleLocalSize = { width: 800, height: 120 };

describe("computeCornerProximity", () => {
  it("stays inactive when the pointer is far from all active corners", () => {
    const state = computeCornerProximity({ x: 500, y: 260 }, sampleRect, sampleLocalSize, ["nw", "ne"]);

    expect(state).toEqual({
      activeCorner: null,
      engaged: false,
      opacity: 0,
      scale: 1,
      x: 0,
      y: 0,
    });
  });

  it("ignores corners that are not listed in the active corner set", () => {
    // Near SW corner of sampleRect (100, 320), while only NW/NE are active.
    const state = computeCornerProximity({ x: 104, y: 316 }, sampleRect, sampleLocalSize, ["nw", "ne"]);

    expect(state.opacity).toBe(0);
    expect(state.engaged).toBe(false);
    expect(state.activeCorner).toBeNull();
  });

  it("ramps smoothly toward each active corner and engages inside the corner hitbox", () => {
    const distances = [110, 60, 30, 10];
    const opacities = distances.map((d) =>
      computeCornerProximity(
        { x: sampleRect.left + d / Math.SQRT2, y: sampleRect.top + d / Math.SQRT2 },
        sampleRect,
        sampleLocalSize,
        ["nw", "ne"],
      ),
    );

    expect(opacities[0].activeCorner).toBe("nw");
    expect(opacities[0].engaged).toBe(false);
    expect(opacities[0].opacity).toBeGreaterThan(0);
    expect(opacities[1].opacity).toBeGreaterThan(opacities[0].opacity);
    expect(opacities[2].opacity).toBeGreaterThan(opacities[1].opacity);
    expect(opacities[3].opacity).toBe(1);
    expect(opacities[3].engaged).toBe(true);
    expect(opacities[3].activeCorner).toBe("nw");

    const neEngaged = computeCornerProximity(
      { x: sampleRect.left + sampleRect.width - 8, y: sampleRect.top + 8 },
      sampleRect,
      sampleLocalSize,
      ["nw", "ne"],
    );
    expect(neEngaged).toMatchObject({ activeCorner: "ne", engaged: true, opacity: 1 });

    const swEngaged = computeCornerProximity(
      { x: sampleRect.left + 8, y: sampleRect.top + sampleRect.height - 8 },
      sampleRect,
      sampleLocalSize,
      ["sw", "se"],
    );
    expect(swEngaged).toMatchObject({ activeCorner: "sw", engaged: true, opacity: 1 });

    const seEngaged = computeCornerProximity(
      { x: sampleRect.left + sampleRect.width - 6, y: sampleRect.top + sampleRect.height - 6 },
      sampleRect,
      sampleLocalSize,
      ["sw", "se"],
    );
    expect(seEngaged).toMatchObject({ activeCorner: "se", engaged: true, opacity: 1 });
  });

  it("wakes softly just outside the border within outsideMarginPx and fades to zero past it", () => {
    const justOutside = computeCornerProximity(
      { x: sampleRect.left - 12, y: sampleRect.top - 12 },
      sampleRect,
      sampleLocalSize,
      ["nw", "ne"],
    );

    expect(justOutside.activeCorner).toBe("nw");
    expect(justOutside.engaged).toBe(false);
    expect(justOutside.opacity).toBeGreaterThan(0);
    expect(justOutside.opacity).toBeLessThan(1);

    const pastOutsideMargin = computeCornerProximity(
      { x: sampleRect.left - RESIZE_RIM_OUTSIDE_MARGIN_PX, y: sampleRect.top },
      sampleRect,
      sampleLocalSize,
      ["nw", "ne"],
    );
    expect(pastOutsideMargin.opacity).toBe(0);

    const pastActivationRadius = computeCornerProximity(
      { x: sampleRect.left + RESIZE_RIM_ACTIVATION_RADIUS_PX, y: sampleRect.top },
      sampleRect,
      sampleLocalSize,
      ["nw", "ne"],
    );
    expect(pastActivationRadius.opacity).toBe(0);

    const atPeakEdgeInside = computeCornerProximity(
      { x: sampleRect.left + RESIZE_RIM_PEAK_RADIUS_PX, y: sampleRect.top },
      sampleRect,
      sampleLocalSize,
      ["nw", "ne"],
    );
    expect(atPeakEdgeInside.engaged).toBe(true);
    expect(atPeakEdgeInside.opacity).toBe(1);
  });

  it("compensates local coordinates and radius scale for CSS transform scaling", () => {
    const scaledRect = { left: 200, top: 300, width: 600, height: 90 };
    const unscaledLocalSize = { width: 800, height: 120 };

    const state = computeCornerProximity({ x: 215, y: 312 }, scaledRect, unscaledLocalSize, ["nw", "ne"]);

    expect(state.scale).toBeCloseTo(0.75, 5);
    expect(state.x).toBeCloseTo(20, 5);
    expect(state.y).toBeCloseTo(16, 5);
    expect(state.engaged).toBe(false);
    expect(state.opacity).toBeGreaterThan(0.8);
  });

  it("returns inactive for empty corners or degenerate zero-sized boxes", () => {
    expect(computeCornerProximity({ x: 100, y: 200 }, sampleRect, sampleLocalSize, []).opacity).toBe(0);
    expect(
      computeCornerProximity({ x: 100, y: 200 }, { left: 100, top: 200, width: 0, height: 120 }, sampleLocalSize, [
        "nw",
      ]).opacity,
    ).toBe(0);
    expect(
      computeCornerProximity({ x: 100, y: 200 }, { left: 100, top: 200, width: 800, height: 0 }, sampleLocalSize, [
        "nw",
      ]).opacity,
    ).toBe(0);
  });
});
