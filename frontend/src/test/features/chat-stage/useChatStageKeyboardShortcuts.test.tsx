import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useChatStageKeyboardShortcuts } from "../../../features/chat-stage/hooks/useChatStageKeyboardShortcuts";

function Harness({ disabled, onAdvance }: { disabled: boolean; onAdvance: () => void }) {
  useChatStageKeyboardShortcuts({ disabled, onAdvance, onToggleAuto: vi.fn() });
  return (
    <div>
      <p data-testid="stage">stage</p>
      <section role="dialog">
        <p data-testid="panel-text">history entry</p>
      </section>
    </div>
  );
}

function pressSpace(target: Element) {
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }));
}

describe("useChatStageKeyboardShortcuts", () => {
  it("advances from the stage while a floating panel is open but ignores keys inside the panel", () => {
    const onAdvance = vi.fn();
    const view = render(<Harness disabled={false} onAdvance={onAdvance} />);

    pressSpace(view.getByTestId("panel-text"));
    expect(onAdvance).not.toHaveBeenCalled();

    pressSpace(view.getByTestId("stage"));
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("stays off while a blocking modal is open", () => {
    const onAdvance = vi.fn();
    const view = render(<Harness disabled onAdvance={onAdvance} />);

    pressSpace(view.getByTestId("stage"));

    expect(onAdvance).not.toHaveBeenCalled();
  });
});
