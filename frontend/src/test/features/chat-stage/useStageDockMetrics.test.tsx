import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  STAGE_DOCK_TOP_VAR,
  STAGE_INPUT_HEIGHT_VAR,
  useStageDockMetrics,
} from "../../../features/chat-stage/hooks/useStageDockMetrics";

const rects: Record<string, { top: number; bottom: number; height: number }> = {
  "chat-stage": { top: 0, bottom: 800, height: 800 },
  "input-layer": { top: 664.4, bottom: 800, height: 135.6 },
  "dialog-stack": { top: 492, bottom: 658, height: 166 },
  "dialog-layer__name": { top: 469, bottom: 495, height: 26 },
  "options-layer": { top: 300, bottom: 658, height: 358 },
};

function Stage({ withOptions }: { withOptions: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useStageDockMetrics(ref);
  return (
    <main className="chat-stage" ref={ref}>
      <div className="dialog-stack">
        <p className="dialog-layer__name" />
        {withOptions ? <div className="options-layer" /> : null}
      </div>
      <div className="input-layer" />
    </main>
  );
}

describe("useStageDockMetrics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("publishes the input height and the highest edge of the dialog, name tag and choices", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const key = Object.keys(rects).find((name) => this.classList.contains(name));
      return (key ? rects[key] : { top: 0, bottom: 0, height: 0 }) as DOMRect;
    });
    const { container, rerender } = render(<Stage withOptions={false} />);
    const stage = container.querySelector<HTMLElement>(".chat-stage")!;
    expect(stage.style.getPropertyValue(STAGE_INPUT_HEIGHT_VAR)).toBe("136px");
    expect(stage.style.getPropertyValue(STAGE_DOCK_TOP_VAR)).toBe("331px");

    rerender(<Stage withOptions />);
    return Promise.resolve().then(() => {
      expect(stage.style.getPropertyValue(STAGE_DOCK_TOP_VAR)).toBe("500px");
    });
  });
});
