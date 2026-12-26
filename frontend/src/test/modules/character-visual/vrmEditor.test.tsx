import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Quaternion, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyState, type VrmControls, type VrmState } from "../../../modules/character-visual/adapters/vrm/state";
import { Editor } from "../../../modules/character-visual/adapters/vrm/VrmEditor";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import { I18nProvider } from "../../../shared/i18n";

afterEach(cleanup);

function lowerArms(controls: VrmControls, value: VrmState = emptyState()) {
  const onChange = vi.fn<(state: VrmState) => void>();
  const session: AvatarSession<VrmState, VrmControls> = {
    capabilities: { mouth: true, blink: true, motion: true, sampling: "single" },
    controls,
    apply: async () => {},
    readState: emptyState,
    setMouthOpen: () => {},
    resize: () => {},
    dispose: () => {},
  };
  render(
    <I18nProvider language="en">
      <Editor session={session} value={value} onChange={onChange} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Lower both arms" }));
  return onChange.mock.calls[0][0];
}

describe("VRM editor arms-down button", () => {
  // In the T-pose the left arm points to +X on VRM 1.0 models and to -X on VRM 0.x models.
  it.each([
    ["1", 1],
    ["0", -1],
  ] as const)("lowers both arms on a VRM meta version %s model", (metaVersion, leftArmX) => {
    const { bones } = lowerArms({ expressions: [], bones: ["leftUpperArm", "rightUpperArm"], metaVersion });
    for (const [name, x] of [
      ["leftUpperArm", leftArmX],
      ["rightUpperArm", -leftArmX],
    ] as const) {
      const hand = new Vector3(x, 0, 0).applyQuaternion(new Quaternion(...bones[name]));
      expect(hand.y, name).toBeCloseTo(-Math.sin(1.2));
      expect(hand.x * x, name).toBeGreaterThan(0);
    }
  });

  it("leaves other bones alone and skips arms the model does not have", () => {
    const value: VrmState = { ...emptyState(), bones: { head: [0, 0, 0, 1] } };
    const { bones } = lowerArms({ expressions: [], bones: ["head", "leftUpperArm"], metaVersion: "1" }, value);
    expect(Object.keys(bones).sort()).toEqual(["head", "leftUpperArm"]);
    expect(bones.head).toEqual([0, 0, 0, 1]);
  });
});
