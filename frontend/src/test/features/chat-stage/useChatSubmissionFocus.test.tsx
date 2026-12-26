import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  shouldAvoidSoftKeyboardFocus,
  useChatSubmissionFocus,
} from "../../../features/chat-stage/hooks/useChatSubmissionFocus";
import type { ChatOption } from "../../../shared/platform/types";

interface HarnessProps {
  avoidInputAutofocus?: boolean;
  inputDisabled?: boolean;
  onBeforeSubmit?: () => void;
  options?: ChatOption[];
  replying?: boolean;
  sessionId?: string;
}

function FocusHarness({
  avoidInputAutofocus,
  inputDisabled = false,
  onBeforeSubmit,
  options = [],
  replying = false,
  sessionId = "session-1",
}: HarnessProps) {
  const { stageRef, rememberSubmission } = useChatSubmissionFocus({
    avoidInputAutofocus,
    blocked: false,
    inputDisabled,
    options,
    replying,
    sessionId,
  });

  return (
    <section ref={stageRef}>
      <div className="agent-question">
        <button className="options-layer__button" type="button">
          Approve
        </button>
      </div>
      <div role="list">
        {options.map((option, index) => {
          const label = typeof option === "string" ? option : option.label;
          const disabled = typeof option === "string" ? false : !option.enabled;
          return (
            <button
              className="options-layer__button"
              disabled={disabled}
              key={`${label}-${index}`}
              onClick={() => rememberSubmission({ kind: "options", index })}
              type="button"
            >
              {label}
            </button>
          );
        })}
      </div>
      <textarea aria-label="Composer" className="input-layer__input" disabled={inputDisabled} />
      <button
        aria-label="Send"
        className="input-layer__send"
        onClick={() => {
          onBeforeSubmit?.();
          rememberSubmission({ kind: "input" });
        }}
        type="button"
      >
        Send
      </button>
    </section>
  );
}

function DesktopSubmitFlowHarness() {
  const [replying, setReplying] = useState(false);
  return (
    <>
      <FocusHarness inputDisabled={replying} onBeforeSubmit={() => setReplying(true)} replying={replying} />
      <button onClick={() => setReplying(false)} type="button">
        Finish reply
      </button>
    </>
  );
}

describe("useChatSubmissionFocus", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("restores focus to the composer on desktop after submitting and re-enabling", () => {
    expect(shouldAvoidSoftKeyboardFocus()).toBe(false);
    render(<DesktopSubmitFlowHarness />);
    const input = screen.getByLabelText("Composer");
    const send = screen.getByRole("button", { name: "Send" });

    act(() => send.focus());
    fireEvent.click(send);
    expect(input).not.toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Finish reply" }));
    expect(input).toHaveFocus();
  });

  it("blurs the active composer and skips post-send refocus in mobile runtime", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    expect(shouldAvoidSoftKeyboardFocus()).toBe(true);

    const { rerender } = render(<FocusHarness />);
    const input = screen.getByLabelText("Composer");
    const send = screen.getByRole("button", { name: "Send" });

    act(() => input.focus());
    expect(input).toHaveFocus();

    fireEvent.click(send);
    expect(input).not.toHaveFocus();

    rerender(<FocusHarness inputDisabled replying />);
    rerender(<FocusHarness inputDisabled={false} replying={false} />);
    expect(input).not.toHaveFocus();

    rerender(<FocusHarness options={["Option A"]} replying={false} />);
    const optionButton = screen.getByRole("button", { name: "Option A" });
    fireEvent.click(optionButton);
    rerender(<FocusHarness options={[]} replying />);
    rerender(<FocusHarness options={[]} replying={false} />);
    expect(input).not.toHaveFocus();
  });

  it("avoids soft keyboard refocus on coarse-pointer web devices", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "web");
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(pointer: coarse)",
      })),
    );
    expect(shouldAvoidSoftKeyboardFocus()).toBe(true);

    const { rerender } = render(<FocusHarness />);
    const input = screen.getByLabelText("Composer");
    const send = screen.getByRole("button", { name: "Send" });

    act(() => input.focus());
    fireEvent.click(send);
    expect(input).not.toHaveFocus();

    rerender(<FocusHarness inputDisabled replying />);
    rerender(<FocusHarness inputDisabled={false} replying={false} />);
    expect(input).not.toHaveFocus();
  });

  it("still focuses follow-up option buttons on mobile without focusing the text input", () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");

    const { rerender } = render(<FocusHarness options={["First", "Second"]} />);
    const input = screen.getByLabelText("Composer");

    fireEvent.click(screen.getByRole("button", { name: "Second" }));
    rerender(<FocusHarness options={["First", "Second"]} replying />);
    rerender(<FocusHarness options={["Next 1", "Next 2"]} replying={false} />);

    expect(screen.getByRole("button", { name: "Next 2" })).toHaveFocus();
    expect(input).not.toHaveFocus();
  });
});
