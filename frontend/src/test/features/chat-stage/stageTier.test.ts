import { describe, expect, it } from "vitest";

import { resolveStageTier, STAGE_TIER_HYSTERESIS_PX } from "../../../features/chat-stage/stageTier";

describe("resolveStageTier", () => {
  it("picks the roomiest tier whose width and height floors the stage clears", () => {
    expect(resolveStageTier({ height: 820, width: 1280 })).toBe("roomy");
    expect(resolveStageTier({ height: 600, width: 1100 })).toBe("standard");
    expect(resolveStageTier({ height: 540, width: 900 })).toBe("compact");
    expect(resolveStageTier({ height: 400, width: 900 })).toBe("tiny");
    expect(resolveStageTier({ height: 900, width: 700 })).toBe("tiny");
  });

  it("only moves up once a floor is cleared by the hysteresis margin", () => {
    expect(resolveStageTier({ height: 600, width: 960 }, "compact")).toBe("compact");
    expect(resolveStageTier({ height: 600, width: 960 + STAGE_TIER_HYSTERESIS_PX }, "compact")).toBe("standard");
    expect(resolveStageTier({ height: 600, width: 960 }, "standard")).toBe("standard");
    expect(resolveStageTier({ height: 600, width: 959 }, "standard")).toBe("compact");
  });

  it("keeps the previous tier while the stage has no size yet", () => {
    expect(resolveStageTier(null, "compact")).toBe("compact");
    expect(resolveStageTier({ height: 0, width: 0 })).toBe("standard");
  });
});
