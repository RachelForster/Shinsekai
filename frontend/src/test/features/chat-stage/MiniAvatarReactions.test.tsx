/// <reference types="vitest/jsdom" />

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MINI_AVATAR_IDLE_BUBBLE_HIDE_MS,
  MiniAvatarStage,
} from "../../../features/chat-stage/components/MiniAvatarStage";
import type { ChatStageSpriteReaction } from "../../../features/chat-stage/state/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

type StageProps = ComponentProps<typeof MiniAvatarStage>;

const noop = () => undefined;
const OLD_LINE = "The old line";

function stage(overrides: Partial<StageProps> = {}) {
  return (
    <I18nProvider language="en">
      <MiniAvatarStage
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={[]}
        batchEnabled={false}
        canAdvance={false}
        dialogCharacterName="Mio"
        dialogText={OLD_LINE}
        dialogVisible
        dockSide="right"
        inputDisabled={false}
        inputValue=""
        notificationVisible={false}
        onAdvance={noop}
        onChangeInput={noop}
        onCommand={noop}
        onExitMiniMode={noop}
        onFlushBatch={noop}
        onInputActivity={noop}
        onPickAttachments={noop}
        onRemoveAttachment={noop}
        onResolveToolConfirmation={noop}
        onSelectOption={noop}
        onSubmit={noop}
        options={[]}
        optionsVisible={false}
        previousMessages={[]}
        sessionId="session-a"
        sprites={[]}
        standaloneDesktopWindow={false}
        status="idle"
        typing={false}
        userDisplayName="Player"
        {...overrides}
      />
    </I18nProvider>
  );
}

function reaction(seq: number, text: string, characterName = "Mio"): ChatStageSpriteReaction {
  return { characterName, deadline: performance.now() + 3600, durationMs: 3600, seq, text };
}

const bubble = () => document.querySelector(".mini-avatar__bubble")!;
const shownText = () =>
  bubble().getAttribute("data-visible") === "true"
    ? (bubble().querySelector(".mini-avatar__bubble-body")?.textContent ?? "")
    : null;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("mini avatar reactions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function renderWithOldLinePutAway() {
    const view = render(stage());
    expect(shownText()).toBe(OLD_LINE);
    wait(MINI_AVATAR_IDLE_BUBBLE_HIDE_MS);
    expect(shownText()).toBeNull();
    return view;
  }

  it("shows each new reaction itself and never brings the old line back", () => {
    const view = renderWithOldLinePutAway();
    for (const [seq, text] of [
      [1, "First reaction"],
      [2, "Second reaction"],
    ] as const) {
      view.rerender(stage({ spriteReaction: reaction(seq, text) }));
      expect(shownText()).toBe(text);
      wait(3600);
      expect(shownText()).toBeNull();
      // The closing bubble fades with the reaction in it, not with the old line.
      expect(bubble()).not.toHaveTextContent(OLD_LINE);
      wait(30000);
      expect(shownText()).toBeNull();
    }
  });

  it("keeps the old line away when the status changes or a notice ends", () => {
    const view = renderWithOldLinePutAway();
    view.rerender(stage({ status: "generating" }));
    expect(shownText()).toBe("Thinking…");
    view.rerender(stage({ status: "idle" }));
    expect(shownText()).toBeNull();
    view.rerender(stage({ notificationText: "Saved", notificationVisible: true }));
    expect(shownText()).toBe("Saved");
    view.rerender(stage());
    expect(shownText()).toBeNull();
  });

  it("puts a finished line away while the microphone is listening", () => {
    render(stage({ status: "listening" }));
    expect(shownText()).toBe(OLD_LINE);
    wait(MINI_AVATAR_IDLE_BUBBLE_HIDE_MS);
    expect(shownText()).toBeNull();
  });

  it("opens for a new line and for the same line spoken again", () => {
    const view = renderWithOldLinePutAway();
    view.rerender(stage({ status: "speaking" }));
    expect(shownText()).toBe(OLD_LINE);
    view.rerender(stage());
    wait(MINI_AVATAR_IDLE_BUBBLE_HIDE_MS);
    expect(shownText()).toBeNull();
    view.rerender(stage({ dialogText: "A new line" }));
    expect(shownText()).toBe("A new line");
  });

  it("does not cover a line, a thought or a choice", () => {
    const spriteReaction = reaction(1, "Reaction");
    const view = render(stage({ spriteReaction }));
    expect(shownText()).toBe(OLD_LINE);
    wait(MINI_AVATAR_IDLE_BUBBLE_HIDE_MS);
    view.rerender(stage({ spriteReaction: reaction(2, "Reaction"), status: "generating" }));
    expect(shownText()).toBe("Thinking…");
    view.rerender(
      stage({ dialogVisible: false, options: ["Yes"], optionsVisible: true, spriteReaction: reaction(3, "Reaction") }),
    );
    expect(bubble()).not.toHaveTextContent("Reaction");
    expect(bubble()).toHaveTextContent("Yes");
  });

  it("names the one who reacts and closes on click without reopening the old line", () => {
    const view = renderWithOldLinePutAway();
    view.rerender(stage({ spriteReaction: reaction(1, "Look at that", "Aoi") }));
    expect(bubble()).toHaveTextContent("Aoi");
    fireEvent.click(bubble());
    expect(shownText()).toBeNull();
    view.rerender(stage({ spriteReaction: reaction(2, "And that", "Aoi") }));
    expect(shownText()).toBe("And that");
  });

  it("forgets a closed reaction when another session reuses its number, but not after a reconnect", () => {
    const view = renderWithOldLinePutAway();
    view.rerender(stage({ spriteReaction: reaction(7, "From the first chat") }));
    fireEvent.click(bubble());
    expect(shownText()).toBeNull();
    // A reconnect restores the same reaction as a new object.
    view.rerender(stage({ spriteReaction: reaction(7, "From the first chat") }));
    expect(shownText()).toBeNull();
    view.rerender(stage({ sessionId: "session-b", spriteReaction: reaction(7, "From the second chat") }));
    expect(shownText()).toBe("From the second chat");
  });

  it.each(["times out", "is closed"])("fades out under the reacting character's name when it %s", (ending) => {
    const speaker = () => bubble().querySelector(".mini-avatar__bubble-speaker")?.textContent;
    const view = renderWithOldLinePutAway();
    expect(speaker()).toBe("Mio");
    view.rerender(stage({ spriteReaction: reaction(1, "Look at that", "Aoi") }));
    if (ending === "is closed") {
      fireEvent.click(bubble());
    } else {
      wait(3600);
    }
    expect(shownText()).toBeNull();
    expect(bubble()).toHaveTextContent("Look at that");
    expect(speaker()).toBe("Aoi");
    view.rerender(stage({ dialogText: "A new line" }));
    expect(shownText()).toBe("A new line");
    expect(speaker()).toBe("Mio");
  });

  it("still recalls the old line when the avatar is clicked", () => {
    renderWithOldLinePutAway();
    fireEvent.click(document.querySelector(".mini-avatar__core")!);
    expect(shownText()).toBe(OLD_LINE);
  });
});
