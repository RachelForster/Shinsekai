import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { buildChatStageViewModel, chatStageReducer, emptyChatState } from "../../../features/chat-stage/chatState";
import {
  BusyLayer,
  NotificationLayer,
  STATUS_NOTIFICATION_OFFSET_VAR,
} from "../../../features/chat-stage/components/StageStatusPills";

describe("stage status pills", () => {
  it("tags the busy pill with its kind and renders an icon beside the text", () => {
    const { container } = render(<BusyLayer hidden={false} kind="voice" text="Synthesizing" />);
    const pill = container.querySelector(".chat-stage__busy");

    expect(pill?.getAttribute("data-status-kind")).toBe("voice");
    expect(pill?.querySelector(".chat-stage__status-icon svg")).not.toBeNull();
    expect(pill?.querySelector(".chat-stage__status-text")?.textContent).toBe("Synthesizing");
  });

  it("renders nothing without text", () => {
    const { container } = render(<BusyLayer hidden={false} text="" />);
    expect(container.querySelector(".chat-stage__busy")).toBeNull();
  });

  it("publishes the notification height so the busy pill stacks beneath it", () => {
    const { rerender, container } = render(
      <div className="chat-stage">
        <NotificationLayer hidden={false} kind="error" spritesVisible text="Closed" />
      </div>,
    );
    const stage = container.querySelector<HTMLElement>(".chat-stage")!;

    expect(container.querySelector(".chat-stage__notification")?.getAttribute("data-status-kind")).toBe("error");
    expect(stage.style.getPropertyValue(STATUS_NOTIFICATION_OFFSET_VAR)).toBe("8px");

    rerender(
      <div className="chat-stage">
        <NotificationLayer hidden spritesVisible text="Closed" />
      </div>,
    );
    expect(stage.style.getPropertyValue(STATUS_NOTIFICATION_OFFSET_VAR)).toBe("");
  });
});

describe("busy kind state", () => {
  const busyEvent = (kind?: "tool") =>
    chatStageReducer(emptyChatState, {
      event: { durationSeconds: 0, kind, seq: 1, text: "Working", ts: 1, type: "busy.show", v: 1 },
      type: "event",
    });

  it("keeps the event kind and falls back to reply", () => {
    expect(buildChatStageViewModel(busyEvent("tool")).busyKind).toBe("tool");
    expect(buildChatStageViewModel(busyEvent()).busyKind).toBe("reply");
  });

  it("clears the kind when the busy pill hides", () => {
    const hidden = chatStageReducer(busyEvent("tool"), {
      event: { seq: 2, ts: 2, type: "busy.hide", v: 1 },
      type: "event",
    });
    expect(hidden.busyKind).toBeUndefined();
  });

  it("marks notifications as errors for errors, failed turns and session close reasons", () => {
    expect(buildChatStageViewModel({ ...emptyChatState, notificationText: "Saved" }).notificationKind).toBe("system");
    // The standalone runtime reports a failed turn only through status "error" plus notificationText.
    expect(
      buildChatStageViewModel({ ...emptyChatState, notificationText: "Turn failed", status: "error" }).notificationKind,
    ).toBe("error");
    expect(
      buildChatStageViewModel({ ...emptyChatState, notificationText: "Gone", sessionClosedReason: "Gone" })
        .notificationKind,
    ).toBe("error");
  });
});
