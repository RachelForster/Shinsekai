import { describe, expect, it } from "vitest";

import {
  formatCallDuration,
  formatVoiceDurationSeconds,
  parseImCallRecord,
} from "../../../features/instant-message/model/callRecord";
import {
  buildImTimelineItems,
  formatImPreviewText,
  formatImTimelinePreview,
  formatTimelineDividerLabel,
  parseMessageAttachments,
} from "../../../features/instant-message/model/messageModel";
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

  it("projects timestamps, grouped messages, mentions, attachments, and optimistic messages from OneBot 12", () => {
    const t0 = new Date(2026, 5, 10, 21, 0).getTime();
    const t1 = t0 + 60_000;
    const t2 = t0 + 10 * 60_000;

    const messages: ImMessage[] = [
      {
        altMessage: "Line one",
        createdAt: t0,
        detailType: "private",
        id: "m1",
        message: [
          { type: "text", data: { text: "Line one" } },
          { type: "voice", data: { file_id: "v1" } },
        ],
        role: "assistant",
        sender: "Nanami",
        seq: 1,
        threadId: "t1",
        userId: "Nanami",
      },
      {
        altMessage: "@Player Line two",
        createdAt: t1,
        detailType: "group",
        id: "m2",
        message: [
          { type: "mention", data: { user_id: "Player" } },
          { type: "text", data: { text: " Line two" } },
        ],
        role: "assistant",
        sender: "Nanami",
        seq: 2,
        threadId: "t1",
        userId: "Nanami",
      },
      {
        altMessage: "Hello [image: pic.png]",
        createdAt: t2,
        detailType: "private",
        id: "m3",
        message: [
          { type: "text", data: { text: "Hello" } },
          { type: "image", data: { file_id: "/tmp/pic.png", name: "pic.png", path: "/tmp/pic.png" } },
        ],
        role: "user",
        sender: "Player",
        seq: 3,
        threadId: "t1",
        userId: "Player",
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
    expect(m2.body).toBe("@Player Line two");
    expect(m2.segments?.[0]).toEqual({ type: "mention", data: { user_id: "Player" } });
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
          altMessage: "Same text",
          createdAt: now,
          detailType: "private",
          id: "u1",
          message: [{ type: "text", data: { text: "Same text" } }],
          role: "user",
          sender: "You",
          seq: 1,
          threadId: "t1",
          userId: "You",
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

  it("parses IM call records and preserves OneBot 12 voice note metadata", () => {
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
          altMessage: "Voice transcript",
          createdAt: t0,
          detailType: "private",
          id: "voice-1",
          message: [
            {
              type: "voice",
              data: {
                duration_ms: 5600,
                file_id: "v-note-1",
                read: false,
                text: "Voice transcript",
                url: "/api/im/threads/t1/voice/v-note-1",
              },
            },
          ],
          role: "assistant",
          sender: "Nanami",
          seq: 1,
          threadId: "t1",
          userId: "Nanami",
        },
        {
          altMessage: "[Shinsekai:call|voice|ended|82|Nanami]",
          createdAt: t0 + 1000,
          detailType: "private",
          id: "call-1",
          message: [
            {
              type: "shinsekai.call_record",
              data: { mode: "voice", outcome: "ended", duration_sec: 82, caller: "Nanami" },
            },
          ],
          role: "system",
          sender: "Nanami",
          seq: 2,
          threadId: "t1",
          userId: "Nanami",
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

  it("defends against undefined wire fields or malformed segments without throwing", () => {
    expect(parseMessageAttachments(undefined)).toEqual({ attachments: [], cleanBody: "" });
    expect(formatImPreviewText(undefined, (() => "") as unknown as Parameters<typeof formatImPreviewText>[1])).toBe("");

    const malformed = {
      altMessage: undefined,
      createdAt: 1_750_000_000_000,
      detailType: "private",
      id: "m-undef",
      message: undefined,
      role: "assistant",
      sender: undefined,
      seq: 1,
      threadId: "t-undef",
      userId: "",
    } as unknown as ImMessage;

    const timeline = buildImTimelineItems({
      characters,
      messages: [malformed],
      now: 1_750_000_000_000,
    });
    const entry = timeline.find((item) => item.type === "message");
    expect(entry).toBeDefined();
    expect(entry?.body).toBe("");
    expect(entry?.attachments).toEqual([]);
  });
});
