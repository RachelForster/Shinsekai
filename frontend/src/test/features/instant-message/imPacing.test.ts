import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildRevealedThreadSummary,
  computeImReplyDelayMs,
  countImPacingUnits,
} from "../../../features/instant-message/model/imPacing";
import { useImMessagePacing } from "../../../features/instant-message/hooks/useImMessagePacing";
import type { ImMessage, ImThreadSummary } from "../../../shared/platform/types";

const baseThread: ImThreadSummary = {
  characters: ["Nanami", "Alice"],
  chatType: "group",
  createdAt: 1000,
  id: "im-group-pacing",
  lastMessageAt: 5000,
  lastPreview: "Final preview",
  playerCharacter: "Player",
  proactiveAllowCalls: true,
  memoryEnabled: true,
  proactiveEnabled: true,
  proactiveIntervalSec: 180,
  systemPrompt: "",
  templateId: "tpl-daily",
  templateName: "Daily Chat",
  title: "Group Chat",
  topic: "Hangout",
  unreadCount: 0,
  updatedAt: 5000,
  voiceFrequency: "occasional",
};

function makeTextMessage(overrides: Partial<ImMessage> & { text?: string }): ImMessage {
  const text = overrides.text ?? "";
  return {
    altMessage: overrides.altMessage ?? text,
    createdAt: overrides.createdAt ?? 2000,
    detailType: overrides.detailType ?? "group",
    id: overrides.id ?? "msg-1",
    message: overrides.message ?? (text ? [{ type: "text", data: { text } }] : []),
    role: overrides.role ?? "assistant",
    sender: overrides.sender ?? "Nanami",
    seq: overrides.seq ?? 1,
    threadId: overrides.threadId ?? baseThread.id,
    userId: overrides.userId ?? "Nanami",
  };
}

describe("IM reply pacing utilities", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts normalized pacing units across CJK, ASCII, and empty messages", () => {
    expect(countImPacingUnits(makeTextMessage({ altMessage: "", text: "" }))).toBe(0);
    expect(countImPacingUnits(makeTextMessage({ text: "Hi" }))).toBe(1);
    expect(countImPacingUnits(makeTextMessage({ text: "Hello world" }))).toBe(5);
    expect(countImPacingUnits(makeTextMessage({ text: "\u4f60\u597d\u5417" }))).toBe(3);
    expect(countImPacingUnits(makeTextMessage({ text: "\u4f60\u597d ok" }))).toBe(3);
  });

  it("scales delay by message length, position, and voice duration while clamping bounds", () => {
    const userMsg = makeTextMessage({ role: "user", text: "Hello from player" });
    const callRecord = makeTextMessage({
      altMessage: "[Shinsekai:call|voice|ended|30|Nanami]",
      message: [
        {
          type: "shinsekai.call_record",
          data: { caller: "Nanami", duration_sec: 30, mode: "voice", outcome: "ended" },
        },
      ],
      role: "assistant",
    });
    expect(computeImReplyDelayMs(userMsg, 0)).toBe(0);
    expect(computeImReplyDelayMs(callRecord, 1)).toBe(0);

    const shortMsg = makeTextMessage({ text: "Hi" });
    const mediumMsg = makeTextMessage({ text: "Wait until tonight and bring coffee" });
    const hugeMsg = makeTextMessage({ text: "word ".repeat(60) });

    expect(computeImReplyDelayMs(shortMsg, 0)).toBe(400);
    expect(computeImReplyDelayMs(mediumMsg, 0)).toBeGreaterThan(computeImReplyDelayMs(shortMsg, 0));
    expect(computeImReplyDelayMs(hugeMsg, 0)).toBe(2000);

    expect(computeImReplyDelayMs(shortMsg, 1)).toBe(750);
    expect(computeImReplyDelayMs(mediumMsg, 1)).toBeGreaterThan(computeImReplyDelayMs(mediumMsg, 0));
    expect(computeImReplyDelayMs(hugeMsg, 1)).toBe(4200);

    const shortVoice = makeTextMessage({
      altMessage: "Hey",
      message: [{ type: "voice", data: { duration_ms: 1000, file_id: "v-short", text: "Hey" } }],
    });
    const longVoice = makeTextMessage({
      altMessage: "Long voice note",
      message: [{ type: "voice", data: { duration_ms: 9000, file_id: "v-long", text: "Long voice note" } }],
    });
    expect(computeImReplyDelayMs(longVoice, 1)).toBeGreaterThan(computeImReplyDelayMs(shortVoice, 1));
    expect(computeImReplyDelayMs(shortVoice, 0)).toBeGreaterThanOrEqual(450);
    expect(computeImReplyDelayMs(longVoice, 1)).toBeLessThanOrEqual(3200);
  });

  it("builds intermediate previews before settling on final server thread summary", () => {
    const first = makeTextMessage({ createdAt: 3200, text: "First bubble preview" });
    const step = buildRevealedThreadSummary(baseThread, first, false);
    expect(step.lastPreview).toBe("First bubble preview");
    expect(step.lastMessageAt).toBe(3200);

    const settled = buildRevealedThreadSummary(baseThread, first, true);
    expect(settled).toBe(baseThread);
  });

  it("staggers multi-bubble group replies, switches typing speaker, and triggers call invite after last bubble", () => {
    vi.useFakeTimers();
    const onIncomingInvite = vi.fn();
    const onRevealMessage = vi.fn();
    const onTouchActivity = vi.fn();
    const onUpsertThread = vi.fn();

    const m1 = makeTextMessage({ createdAt: 2100, id: "m1", sender: "Nanami", seq: 1, text: "Hi" });
    const m2 = makeTextMessage({
      createdAt: 2200,
      id: "m2",
      sender: "Alice",
      seq: 2,
      text: "Sure, I will bring coffee!",
    });
    const m3 = makeTextMessage({
      altMessage: "Voice ping",
      createdAt: 2300,
      id: "m3",
      message: [{ type: "voice", data: { duration_ms: 4000, file_id: "v3", text: "Voice ping" } }],
      sender: "Nanami",
      seq: 3,
    });

    const d1 = computeImReplyDelayMs(m1, 0);
    const d2 = computeImReplyDelayMs(m2, 1);
    const d3 = computeImReplyDelayMs(m3, 2);

    const { result } = renderHook(() =>
      useImMessagePacing({
        onIncomingInvite,
        onRevealMessage,
        onTouchActivity,
        onUpsertThread,
      }),
    );

    act(() => {
      result.current.enqueueMessages({
        incomingCall: { caller: "Nanami", mode: "voice", reason: "Quick chat?" },
        messages: [m1, m2, m3],
        thread: baseThread,
      });
    });

    expect(onRevealMessage).not.toHaveBeenCalled();
    expect(result.current.typingState).toEqual({ isVoice: false, speaker: "Nanami", threadId: baseThread.id });

    act(() => {
      vi.advanceTimersByTime(d1 - 1);
    });
    expect(onRevealMessage).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(1);
    expect(onRevealMessage.mock.calls[0][1]).toBe(m1);
    expect(onRevealMessage.mock.calls[0][0].lastPreview).toBe("Hi");
    expect(result.current.typingState).toEqual({ isVoice: false, speaker: "Alice", threadId: baseThread.id });

    act(() => {
      vi.advanceTimersByTime(d2);
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(2);
    expect(onRevealMessage.mock.calls[1][1]).toBe(m2);
    expect(result.current.typingState).toEqual({ isVoice: true, speaker: "Nanami", threadId: baseThread.id });
    expect(onIncomingInvite).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(d3 - 1);
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(2);
    expect(onIncomingInvite).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(3);
    expect(onRevealMessage.mock.calls[2][0]).toBe(baseThread);
    expect(onRevealMessage.mock.calls[2][1]).toBe(m3);
    expect(result.current.typingState).toBeNull();
    expect(onIncomingInvite).toHaveBeenCalledTimes(1);
    expect(onTouchActivity).toHaveBeenCalledTimes(3);
  });

  it("supports immediate delivery, flushPending, cancelPending, and unmount cache commit", () => {
    vi.useFakeTimers();
    const onIncomingInvite = vi.fn();
    const onRevealMessage = vi.fn();
    const onUpsertThread = vi.fn();

    const m1 = makeTextMessage({ id: "m1", seq: 1, text: "One" });
    const m2 = makeTextMessage({ id: "m2", seq: 2, text: "Two" });

    const { result, unmount } = renderHook(() =>
      useImMessagePacing({ onIncomingInvite, onRevealMessage, onUpsertThread }),
    );

    act(() => {
      result.current.enqueueMessages({
        immediate: true,
        incomingCall: { caller: "Nanami", mode: "voice", reason: "Now" },
        messages: [m1, m2],
        thread: baseThread,
      });
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(2);
    expect(onIncomingInvite).toHaveBeenCalledTimes(1);
    expect(result.current.typingState).toBeNull();

    act(() => {
      result.current.enqueueMessages({
        incomingCall: { caller: "Nanami", mode: "video", reason: "Flush test" },
        messages: [m1, m2],
        thread: baseThread,
      });
    });
    act(() => {
      result.current.flushPending({ suppressIncomingCall: true, threadId: baseThread.id });
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(4);
    expect(onIncomingInvite).toHaveBeenCalledTimes(1);
    expect(result.current.typingState).toBeNull();

    act(() => {
      result.current.enqueueMessages({ messages: [m1, m2], thread: baseThread });
      result.current.cancelPending(baseThread.id);
      vi.advanceTimersByTime(10_000);
    });
    expect(onRevealMessage).toHaveBeenCalledTimes(4);
    expect(result.current.typingState).toBeNull();

    act(() => {
      result.current.enqueueMessages({
        incomingCall: { caller: "Nanami", mode: "voice", reason: "Unmount test" },
        messages: [m1, m2],
        thread: baseThread,
      });
    });
    unmount();
    expect(onRevealMessage).toHaveBeenCalledTimes(6);
    expect(onIncomingInvite).toHaveBeenCalledTimes(1);
  });
});
