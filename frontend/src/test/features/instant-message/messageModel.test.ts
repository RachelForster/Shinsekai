import { describe, expect, it } from "vitest";

import {
  formatCallDuration,
  formatVoiceDurationSeconds,
  parseImCallRecord,
} from "../../../features/instant-message/callRecord";
import {
  buildImTimelineItems,
  formatImPreviewText,
  formatImTimelinePreview,
  formatTimelineDividerLabel,
  parseMessageAttachments,
} from "../../../features/instant-message/messageModel";
import { SELF_PERSONA_ID } from "../../../shared/playerCharacterOptions";
import type { Character, ImMessage } from "../../../shared/platform/types";

const characters: Character[] = [
  {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#ffffff",
    emotion_tags: "",
    name: "Nanami",
    portrait_crop: { x: 0.4, y: 0.25, zoom: 1.5 },
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "nanami",
    sprite_scale: 1,
    sprites: [{ path: "/sprites/nanami.png" }],
  },
  {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#ffffff",
    emotion_tags: "",
    id: SELF_PERSONA_ID,
    name: "Player",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "__self__",
    sprite_scale: 1,
    sprites: [{ path: "/sprites/self.png" }],
  },
];

describe("instant-message messageModel", () => {
  it("extracts attachment tags while preserving clean body text", () => {
    expect(parseMessageAttachments("Look at this\n[image: photo.png] [file: notes.pdf]")).toEqual({
      attachments: [
        { kind: "image", name: "photo.png" },
        { kind: "file", name: "notes.pdf" },
      ],
      cleanBody: "Look at this",
    });
  });

  it("formats same-day and cross-day divider labels", () => {
    const now = new Date(2026, 5, 10, 18, 0).getTime();
    const sameDay = new Date(2026, 5, 10, 14, 30).getTime();
    const yesterday = new Date(2026, 5, 9, 21, 15).getTime();

    expect(formatTimelineDividerLabel(sameDay, now)).toMatch(/14:30|2:30/);
    expect(formatTimelineDividerLabel(yesterday, now)).toContain("9");
    expect(formatTimelineDividerLabel(Number.NaN, now)).toBe("");
  });

  it("projects timestamps, grouped messages, avatars, attachments, and optimistic messages", () => {
    const t0 = new Date(2026, 5, 10, 21, 0).getTime();
    const t1 = t0 + 60_000;
    const t2 = t0 + 10 * 60_000;

    const messages: ImMessage[] = [
      {
        attachments: [],
        createdAt: t0,
        id: "m1",
        messageType: "text",
        role: "assistant",
        sender: "Nanami",
        seq: 1,
        text: "Line one",
        threadId: "t1",
        voiceId: "v1",
      },
      {
        attachments: [],
        createdAt: t1,
        id: "m2",
        messageType: "text",
        role: "assistant",
        sender: "Nanami",
        seq: 2,
        text: "Line two",
        threadId: "t1",
      },
      {
        attachments: [{ kind: "image", name: "pic.png", path: "/tmp/pic.png" }],
        createdAt: t2,
        id: "m3",
        messageType: "text",
        role: "user",
        sender: "Player",
        seq: 3,
        text: "Hello",
        threadId: "t1",
      },
    ];

    const items = buildImTimelineItems({
      characters,
      messages,
      now: t2,
      optimisticPending: {
        attachments: [],
        createdAt: t2 + 1000,
        id: "opt-1",
        text: "Pending follow-up",
      },
      playerCharacterName: "Player",
    });

    expect(items.map((item) => item.type)).toEqual([
      "timestamp",
      "message",
      "message",
      "timestamp",
      "message",
      "message",
    ]);

    const m1 = items[1] as Extract<(typeof items)[number], { type: "message" }>;
    const m2 = items[2] as Extract<(typeof items)[number], { type: "message" }>;
    const m3 = items[4] as Extract<(typeof items)[number], { type: "message" }>;
    const optimistic = items[5] as Extract<(typeof items)[number], { type: "message" }>;

    expect(m1.avatar.path).toBe("/sprites/nanami.png");
    expect(m1.voiceId).toBe("v1");
    expect(m1.isGroupedWithPrev).toBe(false);
    expect(m2.isGroupedWithPrev).toBe(true);
    expect(m3.attachments).toEqual([{ kind: "image", name: "pic.png" }]);
    expect(m3.avatar.path).toBe("/sprites/self.png");
    expect(optimistic.isOptimistic).toBe(true);
    expect(optimistic.body).toBe("Pending follow-up");
  });

  it("deduplicates optimistic user message once matching server entry lands", () => {
    const now = new Date(2026, 5, 10, 21, 5).getTime();
    const items = buildImTimelineItems({
      characters: [],
      messages: [
        {
          attachments: [],
          createdAt: now,
          id: "u1",
          messageType: "text",
          role: "user",
          sender: "You",
          seq: 1,
          text: "Same text",
          threadId: "t1",
        },
      ],
      now,
      optimisticPending: {
        attachments: [],
        createdAt: now + 500,
        id: "opt-1",
        text: "Same text",
      },
      playerCharacterName: "You",
    });

    const messages = items.filter((item) => item.type === "message");
    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe("u1");
  });

  it("parses IM call records and preserves voice note metadata", () => {
    expect(parseImCallRecord("[Shinsekai:call|video|ended|82|Nanami]")).toEqual({
      caller: "Nanami",
      durationSec: 82,
      mode: "video",
      outcome: "ended",
    });
    expect(parseImCallRecord("System: [Shinsekai:call|voice|missed|0|Alice]")).toEqual({
      caller: "Alice",
      durationSec: 0,
      mode: "voice",
      outcome: "missed",
    });
    expect(formatCallDuration(125)).toBe("02:05");
    expect(formatVoiceDurationSeconds(5600)).toBe(6);

    const t0 = new Date(2026, 5, 10, 22, 0).getTime();
    const items = buildImTimelineItems({
      characters,
      messages: [
        {
          attachments: [],
          createdAt: t0,
          id: "voice-1",
          messageType: "voice",
          role: "assistant",
          sender: "Nanami",
          seq: 1,
          text: "Voice transcript",
          threadId: "t1",
          voiceDurationMs: 5600,
          voiceId: "v-note-1",
          voiceRead: false,
          voiceUrl: "/api/im/threads/t1/voice/v-note-1",
        },
        {
          attachments: [],
          createdAt: t0 + 1000,
          id: "call-1",
          messageType: "call_record",
          role: "system",
          sender: "Nanami",
          seq: 2,
          text: "[Shinsekai:call|voice|ended|82|Nanami]",
          threadId: "t1",
        },
      ],
      now: t0 + 2000,
      playerCharacterName: "Player",
    });

    expect(items.map((item) => item.type)).toEqual(["timestamp", "message", "call_record"]);
    const voiceMsg = items[1] as Extract<(typeof items)[number], { type: "message" }>;
    const callItem = items[2] as Extract<(typeof items)[number], { type: "call_record" }>;
    expect(voiceMsg.messageType).toBe("voice");
    expect(voiceMsg.voiceDurationMs).toBe(5600);
    expect(callItem.record).toEqual({ caller: "Nanami", durationSec: 82, mode: "voice", outcome: "ended" });

    const fakeT = ((key: string, values?: Record<string, string | number>) =>
      `${key}:${JSON.stringify(values ?? {})}`) as unknown as Parameters<typeof formatImPreviewText>[1];
    expect(formatImPreviewText("[Shinsekai:call|video|declined|0|Nanami]", fakeT)).toBe(
      "im.callRecord.videoDeclined:{}",
    );
    expect(formatImTimelinePreview(voiceMsg, fakeT)).toBe('im.preview.voiceNote:{"seconds":6}');
  });
});
