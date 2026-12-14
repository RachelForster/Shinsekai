import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useDialogControlsDensity } from "../../../features/chat-stage/hooks/useDialogControlsDensity";

/** A stage holding the toolbar, whose rail reports the given width at each density. */
function mountToolbar(widths: Record<"full" | "tight" | "compact", number>) {
  const stage = document.createElement("div");
  stage.className = "chat-stage";
  const root = document.createElement("div");
  const surface = document.createElement("div");
  const rail = document.createElement("div");
  rail.append(document.createElement("button"));
  surface.append(rail);
  root.append(surface);
  stage.append(root);
  document.body.append(stage);

  let stageWidth = 1280;
  Object.defineProperty(stage, "clientWidth", { configurable: true, get: () => stageWidth });
  Object.defineProperty(rail, "scrollWidth", {
    configurable: true,
    get: () => widths[(root.dataset.density as keyof typeof widths) || "full"],
  });
  return {
    refs: { railRef: { current: rail }, rootRef: { current: root }, surfaceRef: { current: surface } },
    resize(width: number) {
      stageWidth = width;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
    },
    root,
  };
}

describe("dialog controls density", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("uses the label-less row where it fits, and folds only when even that row does not", () => {
    const toolbar = mountToolbar({ compact: 400, full: 740, tight: 600 });
    const { result } = renderHook(() => useDialogControlsDensity({ hidden: false, ...toolbar.refs }));
    expect(toolbar.root.dataset.density).toBe("full");

    // 560 - 2 * 12 safe inset = 536 of room: tight (600) does not fit, compact (400) does.
    toolbar.resize(560);
    expect(toolbar.root.dataset.density).toBe("compact");
    expect(result.current.overflowing).toBe(false);

    toolbar.resize(360);
    expect(result.current.overflowing).toBe(true);

    toolbar.resize(1280);
    expect(toolbar.root.dataset.density).toBe("full");
    expect(result.current.overflowing).toBe(false);
  });
});
