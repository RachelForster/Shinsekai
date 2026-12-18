import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpPlatform } from "../../../shared/platform/httpPlatform";

afterEach(() => vi.unstubAllGlobals());

describe("IM HTTP platform adapter", () => {
  it("normalizes canonical OneBot 12 thread, message, call-record, and voice segment URLs", async () => {
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/im/threads") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          json: async () => ({
            threads: [
              {
                id: "im_1",
                title: "Nanami",
                chatType: "dm",
                characters: ["Nanami"],
                playerCharacter: "User",
                templateId: "tpl_1",
                templateName: "Campus",
                systemPrompt: "",
                topic: "",
                voiceFrequency: "occasional",
                proactiveEnabled: true,
                proactiveIntervalSec: 180,
                proactiveAllowCalls: true,
                lastPreview: "Hello!",
                unreadCount: 1,
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_100_000,
                lastMessageAt: 1_700_000_100_000,
              },
            ],
          }),
        };
      }
      if (url.endsWith("/api/im/threads/im_1") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          json: async () => ({
            thread: {
              id: "im_1",
              title: "Nanami",
              chatType: "dm",
              characters: ["Nanami"],
              lastPreview: "Hello!",
              createdAt: 1_700_000_000_000,
              updatedAt: 1_700_000_100_000,
              lastMessageAt: 1_700_000_100_000,
            },
            messages: [
              {
                id: "m1",
                threadId: "im_1",
                seq: 1,
                role: "assistant",
                detailType: "private",
                userId: "Nanami",
                sender: "Nanami",
                message: [
                  {
                    type: "voice",
                    data: {
                      file_id: "imv_1",
                      url: "/api/im/threads/im_1/voice/imv_1",
                      duration_ms: 2400,
                      text: "Voice note",
                      read: false,
                    },
                  },
                ],
                altMessage: "Voice note",
                createdAt: 1_700_000_100_000,
              },
            ],
            context: {
              templateId: "tpl_1",
              templateName: "Campus",
              templateScenario: "Rooftop",
              hasCustomSystemPrompt: false,
              sharedMemoryAvailable: true,
              sharedMemoryStatus: "ready",
              ttsConfigured: true,
              ttsProvider: "gpt_sovits",
            },
          }),
        };
      }
      if (url.endsWith("/api/im/threads/im_1/messages") && init?.method === "POST") {
        return {
          ok: true,
          json: async () => ({
            thread: {
              id: "im_1",
              title: "Nanami",
              chatType: "dm",
              characters: ["Nanami"],
              lastPreview: "Hi back!",
              createdAt: 1_700_000_000_000,
              updatedAt: 1_700_000_200_000,
              lastMessageAt: 1_700_000_200_000,
            },
            userMessage: {
              id: "m2",
              threadId: "im_1",
              seq: 2,
              role: "user",
              detailType: "private",
              userId: "User",
              sender: "User",
              message: [{ type: "text", data: { text: "Hi" } }],
              altMessage: "Hi",
              createdAt: 1_700_000_190_000,
            },
            appendedMessages: [
              {
                id: "m3",
                threadId: "im_1",
                seq: 3,
                role: "assistant",
                detailType: "private",
                userId: "Nanami",
                sender: "Nanami",
                message: [{ type: "text", data: { text: "Hi back!" } }],
                altMessage: "Hi back!",
                createdAt: 1_700_000_200_000,
              },
            ],
            recalledMemoryCount: 1,
          }),
        };
      }
      if (url.endsWith("/api/im/threads/im_1/call-records") && init?.method === "POST") {
        return {
          ok: true,
          json: async () => ({
            thread: {
              id: "im_1",
              title: "Nanami",
              chatType: "dm",
              characters: ["Nanami"],
              lastPreview: "[Shinsekai:call|voice|ended|15|Nanami]",
              createdAt: 1_700_000_000_000,
              updatedAt: 1_700_000_300_000,
              lastMessageAt: 1_700_000_300_000,
            },
            message: {
              id: "m4",
              threadId: "im_1",
              seq: 4,
              role: "system",
              detailType: "private",
              userId: "Nanami",
              sender: "Nanami",
              message: [
                {
                  type: "shinsekai.call_record",
                  data: { mode: "voice", outcome: "ended", duration_sec: 15, caller: "Nanami" },
                },
              ],
              altMessage: "[Shinsekai:call|voice|ended|15|Nanami]",
              createdAt: 1_700_000_300_000,
            },
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", mockFetch);

    const platform = createHttpPlatform("http://127.0.0.1:8787", "tok-123");
    const list = await platform.im.listThreads();
    expect(list[0].lastPreview).toBe("Hello!");
    expect(list[0].lastMessageAt).toBe(1_700_000_100_000);

    const detail = await platform.im.getThread("im_1");
    expect(detail.messages[0].altMessage).toBe("Voice note");
    expect(detail.messages[0].message[0]).toEqual({
      type: "voice",
      data: {
        file_id: "imv_1",
        duration_ms: 2400,
        read: false,
        text: "Voice note",
        url: "http://127.0.0.1:8787/api/im/threads/im_1/voice/imv_1?shinsekai_bridge_token=tok-123",
      },
    });

    const sent = await platform.im.sendMessage("im_1", { message: [{ type: "text", data: { text: "Hi" } }] });
    expect(sent.userMessage?.sender).toBe("User");
    expect(sent.userMessage?.altMessage).toBe("Hi");
    expect(sent.appendedMessages[0].altMessage).toBe("Hi back!");

    const rec = await platform.im.recordCall("im_1", { mode: "voice", outcome: "ended", durationSec: 15 });
    expect(rec.thread.lastPreview).toBe("[Shinsekai:call|voice|ended|15|Nanami]");
    expect(rec.message.message[0]).toEqual({
      type: "shinsekai.call_record",
      data: { mode: "voice", outcome: "ended", duration_sec: 15, caller: "Nanami" },
    });
  });

  it("defensively maps legacy speaker/content/timestampMs/preview and ASR transcript payloads", async () => {
    const mockFetch = vi.fn(async (url: string) => {
      if (url.endsWith("/api/im/threads/im_legacy")) {
        return {
          ok: true,
          json: async () => ({
            thread: {
              id: "im_legacy",
              title: "Legacy",
              characters: ["Nanami"],
              preview: "Old preview",
              createdAt: "2026-12-18T00:00:00Z",
              updatedAt: 1_700_000_050_000,
            },
            messages: [
              {
                id: "m_old",
                threadId: "im_legacy",
                seq: 1,
                role: "assistant",
                speaker: "Nanami",
                content: "Legacy body [image: a.png]",
                messageType: "text",
                timestampMs: 1_700_000_050_000,
              },
            ],
            context: {
              templateId: "",
              templateName: "",
              templateScenario: "",
              hasCustomSystemPrompt: false,
              sharedMemoryAvailable: false,
              sharedMemoryStatus: "disabled",
              ttsConfigured: false,
              ttsProvider: "",
            },
          }),
        };
      }
      if (url.endsWith("/api/ai/asr/transcribe")) {
        return {
          ok: true,
          json: async () => ({
            transcript: "Recognized speech",
            provider: "sensevoice",
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", mockFetch);

    const platform = createHttpPlatform("http://127.0.0.1:8787", "tok");
    const detail = await platform.im.getThread("im_legacy");
    expect(detail.thread.lastPreview).toBe("Old preview");
    expect(detail.thread.lastMessageAt).toBe(1_700_000_050_000);
    expect(detail.thread.createdAt).toBe(Date.parse("2026-12-18T00:00:00Z"));
    expect(detail.messages[0]).toMatchObject({
      altMessage: "Legacy body [image: a.png]",
      createdAt: 1_700_000_050_000,
      message: [{ type: "text", data: { text: "Legacy body [image: a.png]" } }],
      sender: "Nanami",
    });

    const asr = await platform.im.transcribeAudio({ audioDataUrl: "data:audio/wav;base64,AAAA" });
    expect(asr).toEqual({ provider: "sensevoice", text: "Recognized speech" });
  });
});
