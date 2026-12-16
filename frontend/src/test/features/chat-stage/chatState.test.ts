import { afterEach, describe, expect, it, vi } from "vitest";

import { buildChatStageViewModel, chatStageReducer, emptyChatState } from "../../../features/chat-stage/chatState";
import { translateMessage, type MessageKey, type MessageValues } from "../../../shared/i18n";
import { chatStageSpriteAxisCenter, limitChatStageSpritesToSlots } from "../../../features/chat-stage/state/sprites";

describe("chatStageReducer", () => {
  it("normalizes legacy snapshot avatar fields and preserves model metadata", () => {
    const legacy = JSON.parse('{"id":"Alice","label":"Alice","path":"static.png"}');
    const model = { id: "Bob", label: "Bob", path: "smile.json", avatarType: "vrm", modelUrl: "bob.vrm" };
    const state = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: { ...emptyChatState, effectImage: null, sprites: [legacy, model] },
    });
    expect(state.sprites[0]).toMatchObject({ avatarType: "static", modelUrl: "" });
    expect(state.sprites[1]).toMatchObject(model);
    const next = chatStageReducer(state, {
      type: "event",
      event: {
        type: "sprite.show",
        characterName: "Bob",
        url: "new.json",
        avatarType: "vrm",
        modelUrl: "bob.vrm",
        scale: 1,
        seq: 1,
        ts: 1,
        v: 1,
      },
    });
    expect(next.sprites[1]).toMatchObject({ avatarType: "vrm", modelUrl: "bob.vrm", path: "new.json" });
  });
  it("resets transient state and the sequence watermark when the session changes", () => {
    let old = chatStageReducer(
      { ...emptyChatState, sessionId: "old", eventSeq: 100 },
      { type: "submitUserMessage", text: "old optimistic input" },
    );
    const snapshot = { ...emptyChatState, effectImage: null, sessionId: "new", eventSeq: 1, dialogText: "New session" };
    const next = chatStageReducer(old, { type: "hydrate", snapshot });
    expect(next.sessionId).toBe("new");
    expect(next.eventSeq).toBe(1);
    expect(next.optimisticSubmission).toBeUndefined();
    expect(next.dialogText).toBe("New session");
    expect(
      chatStageReducer(next, {
        type: "event",
        event: { type: "notification.change", seq: 2, ts: 0, v: 1, text: "new" },
      }).notificationText,
    ).toBe("new");
    expect(chatStageReducer(next, { type: "hydrate", snapshot: { ...snapshot, eventSeq: 0 } })).toBe(next);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([-30_000, 30_000])("times image events locally despite a wall-clock offset of %s", (offset) => {
    vi.spyOn(Date, "now").mockReturnValue(100_000 + offset);
    vi.spyOn(performance, "now").mockReturnValue(500);
    const state = chatStageReducer(emptyChatState, {
      type: "event",
      receivedAt: 500,
      event: { type: "effect.image.show", v: 1, seq: 1, ts: 100_000, durationMs: 8800, label: "key", url: "key.png" },
    });
    expect(state.effectImage).toMatchObject({ deadline: 9300, durationMs: 8800 });
  });

  it("restores only the remaining image duration and never extends it on repeated snapshots", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(500);
    vi.spyOn(Date, "now").mockReturnValue(9_000_000);
    const snapshot = {
      ...emptyChatState,
      sessionId: "session",
      eventSeq: 1,
      serverTimeMs: 108_000,
      effectImage: { expiresAt: 108_800, durationMs: 8800, seq: 1, label: "key", url: "key.png" },
    };
    const restored = chatStageReducer(emptyChatState, { type: "hydrate", snapshot, receivedAt: 500 });
    expect(restored.effectImage?.deadline).toBe(1300);
    clock.mockReturnValue(900);
    const repeated = chatStageReducer(restored, { type: "hydrate", snapshot, receivedAt: 900 });
    expect(repeated.effectImage?.deadline).toBe(1300);
    const expired = chatStageReducer(repeated, { type: "hydrate", snapshot: { ...snapshot, serverTimeMs: 109_000 } });
    expect(expired.effectImage).toBeNull();
  });

  it.each(["asset://street.png", ""])("clears old sprites on background switch to %s and reallocates slots", (url) => {
    const oldScene = {
      ...emptyChatState,
      backgroundPath: "asset://room.png",
      sprites: [
        {
          avatarType: "static",
          modelUrl: "",
          id: "Mio:0",
          label: "Mio",
          characterName: "Mio",
          path: "mio.png",
          slot: 0,
        },
        {
          avatarType: "static",
          modelUrl: "",
          id: "Ren:1",
          label: "Ren",
          characterName: "Ren",
          path: "ren.png",
          slot: 1,
        },
      ],
    };
    const unchanged = chatStageReducer(oldScene, {
      type: "event",
      event: { type: "background.change", url: oldScene.backgroundPath, seq: 1, ts: 1, v: 1 },
    });
    expect(unchanged.sprites).toEqual(oldScene.sprites);

    const cleared = chatStageReducer(unchanged, {
      type: "event",
      event: { type: "background.change", url, seq: 2, ts: 2, v: 1 },
    });
    expect(cleared.sprites).toEqual([]);
    expect(oldScene.sprites).toHaveLength(2);

    const returned = chatStageReducer(cleared, {
      type: "event",
      event: {
        avatarType: "static",
        modelUrl: "",
        type: "sprite.show",
        characterName: "Ren",
        url: "ren-happy.png",
        scale: 1,
        slot: 0,
        seq: 3,
        ts: 3,
        v: 1,
      },
    });
    expect(returned.sprites).toHaveLength(1);
    expect(returned.sprites[0]).toMatchObject({ characterName: "Ren", slot: 0, path: "ren-happy.png" });
  });

  it("applies background and BGM changes from the runtime stream", () => {
    const withBackground = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        ts: 1,
        type: "background.change",
        url: "asset://night-street.png",
        v: 1,
      },
      type: "event",
    });
    const withBgm = chatStageReducer(withBackground, {
      event: {
        seq: 2,
        ts: 2,
        type: "bgm.change",
        url: "asset://night-theme.mp3",
        v: 1,
      },
      type: "event",
    });

    expect(withBgm.backgroundPath).toBe("asset://night-street.png");
    expect(withBgm.bgmPath).toBe("asset://night-theme.mp3");
    expect(buildChatStageViewModel(withBgm).bgmPath).toBe("asset://night-theme.mp3");
  });

  it("optimistically commits a user message and clears the input draft atomically", () => {
    const state = chatStageReducer(
      {
        ...emptyChatState,
        dialogHtml: "<p>old reply</p>",
        dialogText: "old reply",
        inputDraft: "hello",
        options: ["old option"],
        userDisplayName: "Aoi",
      },
      { text: "hello", type: "submitUserMessage" },
    );

    expect(state.characterName).toBe("Aoi");
    expect(state.dialogHtml).toBeUndefined();
    expect(state.dialogText).toBe("hello");
    expect(state.inputDraft).toBe("");
    expect(state.options).toEqual([]);
    expect(state.status).toBe("generating");
  });

  it("presents a backend ASR final transcript as an automatically submitted user turn", () => {
    const state = chatStageReducer(
      {
        ...emptyChatState,
        asrEnabled: true,
        asrRunning: true,
        inputDraft: "hello wor",
        status: "listening",
        userDisplayName: "Aoi",
      },
      {
        event: {
          seq: 1,
          text: "hello world",
          ts: 1,
          type: "asr.final",
          v: 1,
        },
        type: "event",
      },
    );

    expect(state.asrTranscript).toBe("hello world");
    expect(state.characterName).toBe("Aoi");
    expect(state.dialogText).toBe("hello world");
    expect(state.inputDraft).toBe("");
    expect(state.status).toBe("generating");
    expect(state.asrEnabled).toBe(true);
    expect(state.asrRunning).toBe(true);
    expect(state.optimisticSubmission?.text).toBe("hello world");
  });

  it("keeps ASR enabled while a character reply temporarily pauses capture", () => {
    const generating = {
      ...emptyChatState,
      asrEnabled: true,
      asrRunning: true,
      status: "generating" as const,
    };

    const pausedForReply = chatStageReducer(generating, {
      event: {
        enabled: true,
        loading: false,
        running: false,
        seq: 1,
        ts: 1,
        type: "asr.state",
        v: 1,
      },
      type: "event",
    });

    expect(pausedForReply.asrEnabled).toBe(true);
    expect(pausedForReply.asrLoading).toBe(false);
    expect(pausedForReply.asrRunning).toBe(false);
    expect(pausedForReply.status).toBe("generating");

    const resumed = chatStageReducer(pausedForReply, {
      event: {
        enabled: true,
        loading: false,
        running: true,
        seq: 2,
        ts: 2,
        type: "asr.state",
        v: 1,
      },
      type: "event",
    });

    expect(resumed.asrEnabled).toBe(true);
    expect(resumed.asrRunning).toBe(true);
    expect(resumed.status).toBe("listening");
  });

  it("hydrates an ASR-final snapshot without restoring a sendable draft", () => {
    const state = chatStageReducer(emptyChatState, {
      snapshot: {
        asrEnabled: true,
        asrRunning: false,
        dialogText: "",
        eventSeq: 4,
        inputDraft: "",
        options: [],
        sessionId: "session-1",
        sprites: [],
        status: "generating",
      },
      type: "hydrate",
    });

    expect(state.inputDraft).toBe("");
    expect(state.options).toEqual([]);
    expect(state.status).toBe("generating");
  });

  it("renders pending stacked messages as newline-separated user dialogue", () => {
    const viewModel = buildChatStageViewModel({
      ...emptyChatState,
      characterName: "Mio",
      dialogHtml: "<p>old reply</p>",
      dialogText: "old reply",
      turnState: {
        enabled: true,
        pendingCount: 2,
        pendingMessages: ["message A", "message B"],
        remainingSeconds: 4,
        scheduled: true,
        typing: false,
      },
      userDisplayName: "Aoi",
    });

    expect(viewModel.dialogCharacterName).toBe("Aoi");
    expect(viewModel.dialogHtml).toBeUndefined();
    expect(viewModel.dialogText).toBe("message A\nmessage B");
    expect(viewModel.layers.dialog).toBe(true);
  });

  it("rolls an optimistic option submission back to the previous presentation", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "Choose",
        options: ["Left", "Right"],
      },
      { source: "submit-option", text: "Left", type: "submitUserMessage" },
    );

    const restored = chatStageReducer(submitted, {
      source: "submit-option",
      type: "rollbackUserSubmission",
    });

    expect(restored.characterName).toBe("Mio");
    expect(restored.dialogText).toBe("Choose");
    expect(restored.options).toEqual(["Left", "Right"]);
    expect(restored.status).toBe("idle");
    expect(restored.optimisticSubmission).toBeUndefined();
  });

  it("keeps normal chat presentation while story progress changes", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "Choose",
        eventSeq: 3,
        options: [
          {
            enabled: true,
            expectedNodeId: "gate",
            expectedRevision: 1,
            id: "go",
            label: "Go",
            source: "story",
          },
        ],
        story: {
          activeCast: [],
          castRevision: 1,
          currentNodeId: "gate",
          currentNodeTitle: "Gate",
          objectives: [],
          options: [],
          revision: 1,
          storyId: "campus",
          storyVersion: 1,
          unlockedNotifications: [],
          visibleVariables: [],
        },
      },
      { source: "submit-option", text: "Go", type: "submitUserMessage" },
    );

    const replaced = chatStageReducer(submitted, {
      event: {
        seq: 4,
        story: {
          activeCast: [],
          castRevision: 1,
          currentNodeId: "ending",
          currentNodeTitle: "Rain",
          ending: { id: "ending", title: "Rain" },
          objectives: [],
          options: [],
          revision: 2,
          storyId: "campus",
          storyVersion: 1,
          unlockedNotifications: [],
          visibleVariables: [],
        },
        ts: 4,
        type: "story.state.replace",
        v: 1,
      },
      type: "event",
    });

    expect(replaced.optimisticSubmission).toEqual(submitted.optimisticSubmission);
    expect(replaced.story?.currentNodeId).toBe("ending");
    expect(replaced.options).toEqual([]);
  });

  it("keeps normal chat presentation when a story-only snapshot reaches an ending", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Aoi",
        dialogText: "Go",
        eventSeq: 3,
        options: [],
        status: "generating",
        story: {
          activeCast: [],
          castRevision: 1,
          currentNodeId: "gate",
          currentNodeTitle: "Gate",
          objectives: [],
          options: [],
          revision: 1,
          storyId: "campus",
          storyVersion: 1,
          unlockedNotifications: [],
          visibleVariables: [],
        },
        userDisplayName: "Aoi",
      },
      { source: "submit-option", text: "Go", type: "submitUserMessage" },
    );

    const polled = chatStageReducer(submitted, {
      event: {
        seq: 4,
        snapshot: {
          characterName: "Aoi",
          dialogText: "Go",
          eventSeq: 4,
          inputDraft: "",
          options: [],
          sprites: [],
          status: "idle",
          story: {
            activeCast: [],
            castRevision: 1,
            currentNodeId: "ending",
            currentNodeTitle: "Rain",
            ending: { id: "ending", title: "Rain" },
            objectives: [],
            options: [],
            revision: 2,
            storyId: "campus",
            storyVersion: 1,
            unlockedNotifications: [],
            visibleVariables: [],
          },
        },
        ts: 4,
        type: "snapshot",
        v: 1,
      },
      type: "event",
    });

    expect(polled.optimisticSubmission).toEqual(submitted.optimisticSubmission);
    expect(polled.story?.ending).toEqual({ id: "ending", title: "Rain" });
  });

  it("preserves a new draft when an earlier submission fails late", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "Previous reply",
        inputDraft: "first message",
        options: ["Left", "Right"],
        userDisplayName: "Aoi",
      },
      { source: "send-message", text: "first message", type: "submitUserMessage" },
    );
    const withNextDraft = chatStageReducer(submitted, { text: "next message", type: "setDraft" });
    const restored = chatStageReducer(withNextDraft, {
      source: "send-message",
      type: "rollbackUserSubmission",
    });

    expect(restored.characterName).toBe("Mio");
    expect(restored.dialogText).toBe("Previous reply");
    expect(restored.options).toEqual(["Left", "Right"]);
    expect(restored.status).toBe("idle");
    expect(restored.inputDraft).toBe("next message");
    expect(restored.optimisticSubmission).toBeUndefined();
  });

  it("clears attachments optimistically and restores them when sending fails", () => {
    const attachment = { kind: "image" as const, name: "scene.png", path: "D:/scene.png" };
    const submitted = chatStageReducer(
      { ...emptyChatState, inputAttachments: [attachment], inputDraft: "Inspect" },
      { source: "send-message", text: "Inspect\n[image: scene.png]", type: "submitUserMessage" },
    );

    expect(submitted.inputAttachments).toEqual([]);
    const restored = chatStageReducer(submitted, {
      source: "send-message",
      type: "rollbackUserSubmission",
    });

    expect(restored.inputAttachments).toEqual([attachment]);
    expect(restored.inputDraft).toBe("Inspect");
  });

  it("does not roll back a submission after a newer authoritative event", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        dialogText: "Choose",
        eventSeq: 1,
        options: ["Left", "Right"],
      },
      { source: "submit-option", text: "Left", type: "submitUserMessage" },
    );
    const replied = chatStageReducer(submitted, {
      event: {
        color: "#fff",
        fullHtml: "<p>Accepted</p>",
        isSystem: false,
        seq: 2,
        speaker: "Mio",
        ts: 2,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });

    const lateRollback = chatStageReducer(replied, {
      source: "submit-option",
      type: "rollbackUserSubmission",
    });

    expect(lateRollback.characterName).toBe("Mio");
    expect(lateRollback.dialogText).toBe("Accepted");
    expect(lateRollback.options).toEqual([]);
    expect(lateRollback.optimisticSubmission).toBeUndefined();
  });

  it("keeps an optimistic user message through unrelated runtime events and stale snapshots", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "old reply",
        eventSeq: 3,
        inputDraft: "hello",
        sprites: [],
        userDisplayName: "Aoi",
      },
      { source: "send-message", text: "hello", type: "submitUserMessage" },
    );
    const withStatus = chatStageReducer(submitted, {
      event: { seq: 4, status: "generating", ts: 4, type: "status.change", v: 1 },
      type: "event",
    });
    const withHistory = chatStageReducer(withStatus, {
      event: {
        entries: [{ id: "user-1", role: "user", text: "Aoi: hello" }],
        seq: 5,
        ts: 5,
        type: "history.replace",
        v: 1,
      },
      type: "event",
    });
    const staleSnapshot = chatStageReducer(withHistory, {
      event: {
        seq: 5,
        snapshot: {
          characterName: "Mio",
          dialogText: "old reply",
          eventSeq: 3,
          inputDraft: "",
          options: [],
          sessionId: "session-1",
          sprites: [],
          status: "idle",
        },
        ts: 5,
        type: "snapshot",
        v: 1,
      },
      type: "event",
    });

    expect(staleSnapshot.characterName).toBe("Aoi");
    expect(staleSnapshot.dialogText).toBe("hello");
    expect(staleSnapshot.status).toBe("generating");
    expect(staleSnapshot.optimisticSubmission?.text).toBe("hello");
    expect(staleSnapshot.historyEntries).toEqual([{ id: "user-1", role: "user", text: "Aoi: hello" }]);
  });

  it("shows the user's own message on a queued (batch) submission", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "previous reply",
        eventSeq: 3,
        options: ["Left", "Right"],
        userDisplayName: "Aoi",
      },
      { queued: true, source: "send-message", text: "my message", type: "submitUserMessage" },
    );

    // Batch mode must not leave the previous turn's reply on screen — the user's
    // own message should be shown just like a non-batched submission.
    expect(submitted.dialogText).toBe("my message");
    expect(submitted.characterName).toBe("Aoi");
    expect(submitted.options).toEqual([]);
    expect(submitted.optimisticSubmission?.text).toBe("my message");
  });

  it("accepts a newer wrapped snapshot when its payload omits eventSeq", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        characterName: "Mio",
        dialogText: "old reply",
        eventSeq: 2,
        inputDraft: "hello",
        userDisplayName: "Aoi",
      },
      { queued: true, source: "send-message", text: "hello", type: "submitUserMessage" },
    );
    const pending = chatStageReducer(submitted, {
      event: {
        seq: 3,
        snapshot: {
          characterName: "Mio",
          dialogText: "old reply",
          inputDraft: "",
          options: [],
          sprites: [],
          status: "idle",
          turnState: {
            enabled: true,
            pendingCount: 1,
            remainingSeconds: 5,
            scheduled: true,
            typing: false,
          },
        },
        ts: 3,
        type: "snapshot",
        v: 1,
      },
      type: "event",
    });

    expect(pending.eventSeq).toBe(3);
    expect(pending.turnState).toMatchObject({ pendingCount: 1, scheduled: true });
  });

  it.each(["send-message", "submit-option"] as const)(
    "keeps the first %s submission through a newer startup feedback snapshot",
    (source) => {
      const submitted = chatStageReducer(
        {
          ...emptyChatState,
          characterName: "",
          dialogText: "Chat started",
          eventSeq: 1,
          options: source === "submit-option" ? ["Take the shortcut"] : [],
          statusMessage: "Chat started",
          userDisplayName: "Aoi",
        },
        { source, text: source === "submit-option" ? "Take the shortcut" : "hello", type: "submitUserMessage" },
      );
      const startupSnapshot = chatStageReducer(submitted, {
        event: {
          seq: 2,
          snapshot: {
            characterName: "Mio",
            dialogText: "Chat started",
            eventSeq: 2,
            inputDraft: "",
            options: [],
            sprites: [],
            status: "generating",
            statusMessage: "Chat started",
            userDisplayName: "Aoi",
          },
          ts: 2,
          type: "snapshot",
          v: 1,
        },
        type: "event",
      });
      const viewModel = buildChatStageViewModel(startupSnapshot);

      expect(startupSnapshot.optimisticSubmission?.source).toBe(source);
      expect(viewModel.dialogCharacterName).toBe("Aoi");
      expect(viewModel.dialogText).toBe(source === "submit-option" ? "Take the shortcut" : "hello");
      expect(viewModel.layers.dialog).toBe(true);
      expect(viewModel.layers.notification).toBe(false);
    },
  );

  it("uses the default user name and removes startup feedback from a first submission", () => {
    const submitted = chatStageReducer(
      {
        ...emptyChatState,
        dialogText: "Chat started",
        statusMessage: "Chat started",
        userDisplayName: "",
      },
      { source: "send-message", text: "hello", type: "submitUserMessage" },
    );
    const viewModel = buildChatStageViewModel(submitted);

    expect(submitted.characterName).toBe(viewModel.userDisplayName);
    expect(submitted.statusMessage).toBeUndefined();
    expect(viewModel.dialogText).toBe("hello");
    expect(viewModel.layers.dialog).toBe(true);
    expect(viewModel.layers.notification).toBe(false);
  });

  it("keeps an optimistic user message when a late initial hydration resolves", () => {
    const submitted = chatStageReducer(
      { ...emptyChatState, eventSeq: 3, inputDraft: "hello", userDisplayName: "Aoi" },
      { source: "send-message", text: "hello", type: "submitUserMessage" },
    );
    const hydrated = chatStageReducer(submitted, {
      snapshot: {
        characterName: "Mio",
        dialogText: "old reply",
        eventSeq: 4,
        inputDraft: "",
        options: [],
        sessionId: "session-1",
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });

    expect(hydrated.characterName).toBe("Aoi");
    expect(hydrated.dialogText).toBe("hello");
    expect(hydrated.optimisticSubmission?.text).toBe("hello");
  });

  it("hydrates runtime snapshots from platform events", () => {
    const state = chatStageReducer(emptyChatState, {
      snapshot: {
        dialogText: "hello",
        eventSeq: 3,
        inputDraft: "",
        options: ["继续"],
        sessionId: "session-1",
        sprites: [],
        status: "streaming",
        wsUrl: "ws://127.0.0.1:8788/ws",
      },
      type: "hydrate",
    });

    expect(state.dialogText).toBe("hello");
    expect(state.eventSeq).toBe(3);
    expect(state.status).toBe("streaming");
    expect(state.options).toEqual(["继续"]);
    expect(state.transportMode).toBe("websocket");
    expect(state.transportState).toBe("connecting");
  });

  it("keeps transient input draft local until submit", () => {
    const state = chatStageReducer(emptyChatState, { text: "draft", type: "setDraft" });
    expect(state.inputDraft).toBe("draft");
    expect(state.status).toBe("idle");
  });

  it("retains chat initialization task events for reconnect diagnostics", () => {
    const state = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        task: {
          createdAt: 1,
          id: "child-init",
          kind: "chat-initialization",
          logs: [],
          message: "Starting voice service.",
          phase: "tts.init",
          progress: 0.42,
          result: null,
          status: "running",
          title: "Starting chat",
          updatedAt: 2,
        },
        ts: 2,
        type: "chat.init.progress",
        v: 1,
      },
      type: "event",
    });

    expect(state.initTask).toMatchObject({ phase: "tts.init", progress: 0.42, status: "running" });
  });

  it("projects stage events into layer visibility state", () => {
    const clearedState = chatStageReducer(
      {
        ...emptyChatState,
        sprites: [{ avatarType: "static", modelUrl: "", id: "stale", label: "Stale", path: "asset://stale.png" }],
      },
      {
        snapshot: {
          dialogText: "",
          eventSeq: 0,
          inputDraft: "",
          options: [],
          sprites: [],
          status: "idle",
        },
        type: "hydrate",
      },
    );
    expect(clearedState.sprites).toEqual([]);

    const spriteState = chatStageReducer(clearedState, {
      event: {
        avatarType: "static",
        modelUrl: "",
        characterName: "Mio",
        scale: 1.1,
        seq: 1,
        ts: 1,
        type: "sprite.show",
        url: "asset://mio.png",
        v: 1,
      },
      type: "event",
    });
    expect(spriteState.layers.sprites).toBe(true);
    expect(spriteState.sprites[0]?.label).toBe("Mio");

    const cgState = chatStageReducer(spriteState, {
      event: {
        seq: 2,
        ts: 2,
        type: "cg.show",
        url: "asset://cg.png",
        v: 1,
      },
      type: "event",
    });
    expect(cgState.layers.cg).toBe(true);
    expect(cgState.layers.sprites).toBe(false);

    const dismissedCgState = chatStageReducer(cgState, { type: "dismissCg" });
    expect(dismissedCgState.cgPath).toBeUndefined();
    expect(dismissedCgState.layers.cg).toBe(false);
    expect(dismissedCgState.layers.sprites).toBe(true);

    const closedState = chatStageReducer(cgState, {
      event: {
        reason: "Closed",
        seq: 3,
        ts: 3,
        type: "session.closed",
        v: 1,
      },
      type: "event",
    });
    expect(closedState.layers.input).toBe(false);
    expect(closedState.layers.options).toBe(false);
    expect(closedState.notificationText).toBe("Closed");
  });

  it("reopens the input layer when hydrate clears closed-session markers", () => {
    const closedState = chatStageReducer(emptyChatState, {
      snapshot: {
        dialogText: "聊天会话已结束。",
        eventSeq: 3,
        inputDraft: "",
        notificationText: "聊天会话已结束。",
        options: [],
        sessionClosedReason: "聊天会话已结束。",
        sprites: [],
        status: "paused",
      },
      type: "hydrate",
    });
    expect(closedState.layers.input).toBe(false);
    expect(closedState.layers.notification).toBe(true);

    const reopenedState = chatStageReducer(closedState, {
      snapshot: {
        dialogText: "语音识别已恢复。",
        eventSeq: 4,
        inputDraft: "",
        notificationText: "",
        options: [],
        sessionClosedReason: "",
        sprites: [],
        status: "listening",
      },
      type: "hydrate",
    });

    expect(reopenedState.layers.input).toBe(true);
    expect(reopenedState.layers.notification).toBe(false);
    expect(reopenedState.notificationText).toBe("");
    expect(reopenedState.sessionClosedReason).toBe("");
  });

  it("builds a stable view model from state", () => {
    const state = chatStageReducer(emptyChatState, {
      event: {
        color: "#fff",
        fullHtml: "<p>Hello<br>world</p>",
        isSystem: false,
        seq: 1,
        speaker: "Nanami",
        ts: 1,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });

    const viewModel = buildChatStageViewModel(state);

    expect(viewModel.dialogCharacterName).toBe("Nanami");
    expect(viewModel.dialogHtml).toContain("Hello");
    expect(viewModel.dialogText).toBe("Hello\nworld");
    expect(viewModel.layers.dialog).toBe(true);
    expect(viewModel.inputDisabled).toBe(false);
    expect(viewModel.transportMode).toBe("snapshot");
    expect(viewModel.transportState).toBe("connecting");
  });

  it("projects user dialog text into a custom nameplate and pure body text", () => {
    const state = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogText: "你：这是一句用户输入",
        eventSeq: 1,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "generating",
        userDisplayName: "澪",
      },
      type: "hydrate",
    });

    const viewModel = buildChatStageViewModel(state);

    expect(viewModel.dialogCharacterName).toBe("澪");
    expect(viewModel.dialogText).toBe("这是一句用户输入");
  });

  it("applies user display name events to the nameplate", () => {
    const state = chatStageReducer(emptyChatState, {
      event: {
        name: "澪",
        seq: 1,
        ts: 1,
        type: "user.display_name.change",
        v: 1,
      },
      type: "event",
    });

    expect(buildChatStageViewModel(state).userDisplayName).toBe("澪");
  });

  it("tracks transport state separately from business runtime status", () => {
    const hydrated = chatStageReducer(emptyChatState, {
      snapshot: {
        dialogText: "hello",
        eventSeq: 1,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    const connected = chatStageReducer(hydrated, {
      event: {
        seq: 1,
        state: "connected",
        transport: "websocket",
        ts: 1,
        type: "transport.state",
        v: 1,
      },
      type: "event",
    });

    expect(connected.status).toBe("idle");
    expect(connected.transportMode).toBe("websocket");
    expect(connected.transportState).toBe("connected");
  });

  it("preserves an observed transport state across later snapshot hydrates", () => {
    const connected = chatStageReducer(emptyChatState, {
      event: {
        seq: 0,
        state: "polling",
        transport: "snapshot",
        ts: 1,
        type: "transport.state",
        v: 1,
      },
      type: "event",
    });

    const hydrated = chatStageReducer(connected, {
      snapshot: {
        dialogText: "hello",
        eventSeq: 0,
        inputDraft: "",
        options: [],
        sessionId: "session-1",
        sprites: [],
        status: "idle",
        wsUrl: "ws://127.0.0.1:8788/ws",
      },
      type: "hydrate",
    });

    expect(hydrated.transportMode).toBe("snapshot");
    expect(hydrated.transportState).toBe("polling");
  });

  it("ignores stale snapshots and stale events after recovery", () => {
    const recovered = chatStageReducer(emptyChatState, {
      snapshot: {
        backgroundPath: "asset://new-bg.png",
        dialogText: "recovered",
        eventSeq: 7,
        inputDraft: "",
        options: ["继续"],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });

    const staleEvent = chatStageReducer(recovered, {
      event: {
        seq: 6,
        text: "old notification",
        ts: 6,
        type: "notification.change",
        v: 1,
      },
      type: "event",
    });
    expect(staleEvent.notificationText).toBeUndefined();
    expect(staleEvent.dialogText).toBe("recovered");

    const staleSnapshot = chatStageReducer(recovered, {
      snapshot: {
        backgroundPath: "asset://old-bg.png",
        dialogText: "stale",
        eventSeq: 5,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    expect(staleSnapshot.backgroundPath).toBe("asset://new-bg.png");
    expect(staleSnapshot.dialogText).toBe("recovered");
  });

  it("hydrates active voice and looping effects from recovery snapshots", () => {
    const recovered = chatStageReducer(emptyChatState, {
      snapshot: {
        activePlayback: {
          characterName: "Mio",
          playbackId: "voice-1",
          rendererId: "renderer-desktop",
          seq: 7,
          url: "asset://voice.wav",
          volume: 0.6,
        },
        dialogText: "speaking",
        eventSeq: 8,
        inputDraft: "",
        loopingEffects: [{ key: "rain", seq: 6, url: "asset://rain.wav" }],
        options: [],
        sprites: [],
        status: "speaking",
      },
      type: "hydrate",
    });

    expect(recovered.audioCommands).toEqual([
      {
        kind: "voice-play",
        characterName: "Mio",
        playbackId: "voice-1",
        rendererId: "renderer-desktop",
        seq: 7,
        url: "asset://voice.wav",
        volume: 0.6,
      },
      {
        key: "rain",
        kind: "effect-loop-start",
        seq: 6,
        url: "asset://rain.wav",
      },
    ]);

    const cleared = chatStageReducer(recovered, {
      snapshot: {
        activePlayback: null,
        dialogText: "done",
        eventSeq: 9,
        inputDraft: "",
        loopingEffects: [],
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    expect(cleared.audioCommands).toEqual([
      { kind: "voice-stop", playbackId: "voice-1", seq: 9 },
      { key: "rain", kind: "effect-loop-stop", seq: 9 },
    ]);
  });

  it("drives layer visibility from control events", () => {
    const withControls = chatStageReducer(emptyChatState, {
      event: {
        durationSeconds: 1.5,
        seq: 1,
        text: "Loading",
        ts: 1,
        type: "busy.show",
        v: 1,
      },
      type: "event",
    });
    expect(withControls.busyText).toBe("Loading");
    expect(withControls.layers.busy).toBe(true);

    const withOptions = chatStageReducer(withControls, {
      event: {
        options: ["继续"],
        seq: 2,
        ts: 2,
        type: "options.show",
        v: 1,
      },
      type: "event",
    });
    expect(withOptions.options).toEqual(["继续"]);
    expect(withOptions.layers.options).toBe(true);
    expect(withOptions.layers.dialog).toBe(false);

    const firstLine = chatStageReducer(withOptions, {
      event: {
        color: "#84C2D5",
        fullHtml: "<p><b>旁白</b>：正式首句</p>",
        isSystem: true,
        seq: 3,
        speaker: "旁白",
        ts: 3,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });
    expect(firstLine.options).toEqual([]);
    expect(firstLine.layers.options).toBe(false);

    const cleared = chatStageReducer(firstLine, {
      event: {
        seq: 4,
        ts: 4,
        type: "options.clear",
        v: 1,
      },
      type: "event",
    });
    expect(cleared.options).toEqual([]);
    expect(cleared.layers.options).toBe(false);

    const hidden = chatStageReducer(cleared, {
      event: {
        seq: 5,
        ts: 5,
        type: "busy.hide",
        v: 1,
      },
      type: "event",
    });
    expect(hidden.busyText).toBeUndefined();
    expect(hidden.layers.busy).toBe(false);
  });

  it("correlates tool confirmation events and disables free-form input", () => {
    const prompted = chatStageReducer(emptyChatState, {
      event: {
        confirmationId: "prompt-1",
        detail: "path=D:/notes/plan.txt",
        risk: "high",
        seq: 1,
        toolName: "file_write",
        ts: 1,
        type: "tool.confirmation.show",
        v: 1,
      },
      type: "event",
    });

    expect(prompted.toolConfirmation?.confirmationId).toBe("prompt-1");
    expect(prompted.layers.options).toBe(true);
    expect(buildChatStageViewModel(prompted).inputDisabled).toBe(true);

    const staleClear = chatStageReducer(prompted, {
      event: {
        confirmationId: "prompt-old",
        seq: 2,
        ts: 2,
        type: "tool.confirmation.clear",
        v: 1,
      },
      type: "event",
    });
    expect(staleClear.toolConfirmation?.confirmationId).toBe("prompt-1");

    const matchingClear = chatStageReducer(staleClear, {
      event: {
        confirmationId: "prompt-1",
        seq: 3,
        ts: 3,
        type: "tool.confirmation.clear",
        v: 1,
      },
      type: "event",
    });
    expect(matchingClear.toolConfirmation).toBeNull();
    expect(matchingClear.layers.options).toBe(false);
    expect(buildChatStageViewModel(matchingClear).inputDisabled).toBe(false);
  });

  it("updates token usage text and clears sprites by character name", () => {
    const withSprite = chatStageReducer(emptyChatState, {
      event: {
        avatarType: "static",
        modelUrl: "",
        characterName: "Mio",
        identityKey: "character:mio",
        scale: 1.1,
        seq: 1,
        slot: 0,
        ts: 1,
        type: "sprite.show",
        url: "asset://mio.png",
        v: 1,
        x: 24,
        y: -18,
      },
      type: "event",
    });
    expect(withSprite.layers.sprites).toBe(true);
    expect(withSprite.sprites).toHaveLength(1);
    expect(withSprite.sprites[0]).toEqual(
      expect.objectContaining({
        identityKey: "character:mio",
        x: 24,
        y: -18,
      }),
    );

    const withNumeric = chatStageReducer(withSprite, {
      event: {
        html: "<b>tokens</b><br>42",
        seq: 2,
        ts: 2,
        type: "numeric.update",
        v: 1,
      },
      type: "event",
    });
    const viewModel = buildChatStageViewModel(withNumeric);
    expect(viewModel.statusText).toBe("idle");
    expect(viewModel.tokenUsageText).toBe("tokens\n42");

    const withoutSprite = chatStageReducer(withNumeric, {
      event: {
        characterName: "Mio",
        seq: 3,
        ts: 3,
        type: "sprite.remove",
        v: 1,
      },
      type: "event",
    });
    expect(withoutSprite.sprites).toEqual([]);
    expect(withoutSprite.layers.sprites).toBe(false);
  });

  it("keeps structured character stats separate from token usage", () => {
    const withStats = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        stats: [
          { icon: "heart", label: "HP", max: 100, value: 72 },
          { icon: "coins", label: "Gold", value: 320 },
        ],
        ts: 1,
        type: "stats.update",
        v: 1,
      },
      type: "event",
    });

    const viewModel = buildChatStageViewModel(withStats);
    expect(viewModel.stats).toEqual([
      { icon: "heart", label: "HP", max: 100, value: 72 },
      { icon: "coins", label: "Gold", value: 320 },
    ]);
    expect(viewModel.tokenUsageText).toBeUndefined();
  });

  it("keeps expression changes in the same display slot and evicts slots by LRU", () => {
    const showSprite = (
      state: typeof emptyChatState,
      seq: number,
      characterName: string,
      slot: number,
      url = `asset://${characterName}-${seq}.png`,
    ) =>
      chatStageReducer(state, {
        event: {
          avatarType: "static",
          modelUrl: "",
          characterName,
          scale: 1,
          seq,
          slot,
          ts: seq,
          type: "sprite.show",
          url,
          v: 1,
        },
        type: "event",
      });

    const mio = showSprite(emptyChatState, 1, "Mio", 2);
    const mioExpression = showSprite(mio, 2, "Mio", 1, "asset://mio-happy.png");
    expect(mioExpression.sprites).toHaveLength(1);
    expect(mioExpression.sprites[0]).toEqual(
      expect.objectContaining({
        id: "Mio",
        path: "asset://mio-happy.png",
        slot: 0,
      }),
    );

    const ren = showSprite(mioExpression, 3, "Ren", 0);
    const nanami = showSprite(ren, 4, "Nanami", 0);
    const refreshedMio = showSprite(nanami, 5, "Mio", 0);
    const aoi = showSprite(refreshedMio, 6, "Aoi", 1);

    expect(aoi.sprites.map((sprite) => sprite.characterName)).toEqual(["Nanami", "Mio", "Aoi"]);
    expect(aoi.sprites.map((sprite) => sprite.slot)).toEqual([2, 0, 1]);
  });

  it("preserves snapshot LRU order so the most recent sprite stays in front", () => {
    const hydrated = chatStageReducer(emptyChatState, {
      snapshot: {
        dialogText: "",
        eventSeq: 3,
        inputDraft: "",
        options: [],
        sprites: [
          { avatarType: "static", modelUrl: "", id: "Aoi:2", label: "Aoi", path: "asset://aoi.png", slot: 2 },
          { avatarType: "static", modelUrl: "", id: "Mio:0", label: "Mio", path: "asset://mio-happy.png", slot: 0 },
        ],
        status: "idle",
      },
      type: "hydrate",
    });

    expect(hydrated.sprites.map((sprite) => sprite.label)).toEqual(["Aoi", "Mio"]);
    expect(hydrated.sprites.map((sprite) => sprite.slot)).toEqual([2, 0]);
  });

  it("maps the latest sprite into the single mobile display slot", () => {
    const sprites = [
      { avatarType: "static", modelUrl: "", id: "Mio", label: "Mio", path: "asset://mio.png", slot: 0 },
      { avatarType: "static", modelUrl: "", id: "Aoi", label: "Aoi", path: "asset://aoi.png", slot: 2 },
    ];

    expect(limitChatStageSpritesToSlots(sprites, 1)).toEqual([
      { avatarType: "static", modelUrl: "", id: "Aoi", label: "Aoi", path: "asset://aoi.png", slot: 0 },
    ]);
    expect(sprites.map((sprite) => sprite.slot)).toEqual([0, 2]);
  });

  it("centers occupied sprite axes with the legacy Qt compensation", () => {
    const left = { avatarType: "static", modelUrl: "", id: "Mio", label: "Mio", path: "mio.png", slot: 0 };
    const middle = { avatarType: "static", modelUrl: "", id: "Ren", label: "Ren", path: "ren.png", slot: 1 };
    const right = { avatarType: "static", modelUrl: "", id: "Aoi", label: "Aoi", path: "aoi.png", slot: 2 };

    expect(chatStageSpriteAxisCenter([left], left, 0)).toBe(50);
    expect(chatStageSpriteAxisCenter([left, middle], left, 0)).toBeCloseTo(100 / 3);
    expect(chatStageSpriteAxisCenter([left, middle], middle, 1)).toBeCloseTo(200 / 3);
    expect(chatStageSpriteAxisCenter([left, middle, right], right, 2)).toBeCloseTo(250 / 3);
    expect(chatStageSpriteAxisCenter([left, middle], left, 0, 2)).toBe(25);
    expect(chatStageSpriteAxisCenter([left, middle], middle, 1, 2)).toBe(75);
    const fourth = { avatarType: "static", modelUrl: "", id: "Sora", label: "Sora", path: "sora.png", slot: 3 };
    expect(chatStageSpriteAxisCenter([left, middle, right, fourth], left, 0, 4)).toBe(12.5);
    expect(chatStageSpriteAxisCenter([left, middle, right, fourth], fourth, 3, 4)).toBe(87.5);
  });

  it("ignores runtime status labels when building token usage text", () => {
    const streaming = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        status: "streaming",
        ts: 1,
        type: "status.change",
        v: 1,
      },
      type: "event",
    });
    const withStatusNumeric = chatStageReducer(streaming, {
      event: {
        html: "streaming",
        seq: 2,
        ts: 2,
        type: "numeric.update",
        v: 1,
      },
      type: "event",
    });

    expect(buildChatStageViewModel(withStatusNumeric).tokenUsageText).toBeUndefined();
    expect(buildChatStageViewModel(withStatusNumeric).statusText).toBe("streaming");
  });

  it("projects command feedback into notifications instead of the dialog layer", () => {
    const state = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogText: "已跳过当前语音。",
        eventSeq: 1,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
        statusMessage: "已跳过当前语音。",
      },
      type: "hydrate",
    });

    const viewModel = buildChatStageViewModel(state);

    expect(viewModel.layers.dialog).toBe(false);
    expect(viewModel.dialogText).toBe("");
    expect(viewModel.layers.notification).toBe(true);
    expect(viewModel.notificationText).toBe("已跳过当前语音。");
  });

  it("routes speakerless system dialog events to notifications", () => {
    const state = chatStageReducer(emptyChatState, {
      event: {
        color: "#fff",
        fullHtml: "<p>等待对话开始</p>",
        isSystem: true,
        seq: 1,
        speaker: "",
        ts: 1,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });

    const viewModel = buildChatStageViewModel(state);

    expect(viewModel.layers.dialog).toBe(false);
    expect(viewModel.notificationText).toBe("等待对话开始");

    const afterStatus = chatStageReducer(state, {
      event: {
        seq: 2,
        status: "idle",
        ts: 2,
        type: "status.change",
        v: 1,
      },
      type: "event",
    });
    expect(buildChatStageViewModel(afterStatus).notificationText).toBe("等待对话开始");
  });

  it("hydrates folded system messages and clears them after dialogue or session close", () => {
    const hydrated = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogHtml: "<p>Waiting for chat</p>",
        dialogText: "Waiting for chat",
        eventSeq: 1,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
        systemMessageText: "Waiting for chat",
      },
      type: "hydrate",
    });
    const systemView = buildChatStageViewModel(hydrated);

    expect(systemView.notificationText).toBe("Waiting for chat");
    expect(systemView.layers.notification).toBe(true);
    expect(systemView.layers.dialog).toBe(false);

    const withDialogue = chatStageReducer(hydrated, {
      event: {
        color: "#fff",
        fullHtml: "<p>Ready now</p>",
        isSystem: false,
        seq: 2,
        speaker: "Mio",
        ts: 2,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });
    expect(withDialogue.systemMessageText).toBeUndefined();
    expect(buildChatStageViewModel(withDialogue).layers.dialog).toBe(true);

    const closed = chatStageReducer(hydrated, {
      event: { reason: "Closed", seq: 2, ts: 2, type: "session.closed", v: 1 },
      type: "event",
    });
    expect(closed.systemMessageText).toBeUndefined();
    expect(buildChatStageViewModel(closed).notificationText).toBe("Closed");
  });

  it("keeps named system narrators in the dialog layer", () => {
    const state = chatStageReducer(emptyChatState, {
      event: {
        color: "#fff",
        fullHtml: "<p><b>旁白</b>：等待对话开始</p>",
        isSystem: true,
        seq: 1,
        speaker: "旁白",
        ts: 1,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });

    const viewModel = buildChatStageViewModel(state);

    expect(viewModel.layers.dialog).toBe(true);
    expect(viewModel.dialogCharacterName).toBe("旁白");
    expect(viewModel.dialogText).toContain("等待对话开始");
    expect(viewModel.layers.notification).toBe(false);
  });

  it("lets reply.finished and status.change control runtime status without fighting each other", () => {
    const generating = chatStageReducer(emptyChatState, {
      type: "setStatus",
      status: "generating",
    });

    const finished = chatStageReducer(generating, {
      event: {
        seq: 1,
        ts: 1,
        type: "reply.finished",
        v: 1,
      },
      type: "event",
    });
    expect(finished.status).toBe("idle");
    expect(finished.notificationText).toBeUndefined();

    const paused = chatStageReducer(finished, {
      event: {
        seq: 2,
        status: "paused",
        ts: 2,
        type: "status.change",
        v: 1,
      },
      type: "event",
    });
    expect(paused.status).toBe("paused");
    expect(paused.notificationText).toBeUndefined();

    const finishedWhilePaused = chatStageReducer(paused, {
      event: {
        seq: 3,
        ts: 3,
        type: "reply.finished",
        v: 1,
      },
      type: "event",
    });
    expect(finishedWhilePaused.status).toBe("paused");
  });

  it("clears transient notifications when interaction resumes through runtime events", () => {
    const withNotification = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        text: "您的消息已提交，正在等待 LLM 处理...",
        ts: 1,
        type: "notification.change",
        v: 1,
      },
      type: "event",
    });
    expect(withNotification.layers.notification).toBe(true);

    const reopenedByDialog = chatStageReducer(withNotification, {
      event: {
        color: "#fff",
        fullHtml: "<p>收到消息：恢复后继续</p>",
        isSystem: false,
        seq: 2,
        speaker: "Nanami",
        ts: 2,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });
    expect(reopenedByDialog.notificationText).toBeUndefined();
    expect(reopenedByDialog.layers.notification).toBe(false);

    const withNotificationAgain = chatStageReducer(withNotification, {
      event: {
        seq: 3,
        ts: 3,
        type: "reply.finished",
        v: 1,
      },
      type: "event",
    });
    expect(withNotificationAgain.notificationText).toBeUndefined();
    expect(withNotificationAgain.layers.notification).toBe(false);
  });

  it("applies live chat turn state events", () => {
    const next = chatStageReducer(emptyChatState, {
      event: {
        seq: 1,
        options: {
          batchEnabled: true,
          batchIdleSeconds: 7,
          interruptEnabled: false,
        },
        state: {
          enabled: true,
          pendingCount: 3,
          pendingMessages: ["one", "two", "three"],
          remainingSeconds: 2,
          scheduled: true,
          typing: false,
        },
        ts: 1,
        type: "chat.turn.state",
        v: 1,
      },
      type: "event",
    });

    expect(next.turnState).toEqual({
      enabled: true,
      pendingCount: 3,
      pendingMessages: ["one", "two", "three"],
      remainingSeconds: 2,
      scheduled: true,
      typing: false,
    });
    expect(next.turnOptions).toEqual({
      batchEnabled: true,
      batchIdleSeconds: 7,
      interruptEnabled: false,
    });
  });

  it("routes speakerless system snapshots via isSystemDialog independently of text language", () => {
    const english = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogText: "Browser preview history cleared.",
        eventSeq: 1,
        inputDraft: "",
        isSystemDialog: true,
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    const englishView = buildChatStageViewModel(english);
    expect(englishView.layers.dialog).toBe(false);
    expect(englishView.layers.notification).toBe(true);
    expect(englishView.notificationText).toBe("Browser preview history cleared.");

    const japanese = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogText: "プレビュー履歴を消去しました。",
        eventSeq: 2,
        inputDraft: "",
        isSystemDialog: true,
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    const japaneseView = buildChatStageViewModel(japanese);
    expect(japaneseView.layers.dialog).toBe(false);
    expect(japaneseView.layers.notification).toBe(true);
    expect(japaneseView.notificationText).toBe("プレビュー履歴を消去しました。");

    const legacy = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogText: "您的消息已提交，正在等待 LLM 处理...",
        eventSeq: 3,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    const legacyView = buildChatStageViewModel(legacy);
    expect(legacyView.layers.dialog).toBe(false);
    expect(legacyView.layers.notification).toBe(true);
    expect(legacyView.notificationText).toBe("您的消息已提交，正在等待 LLM 处理...");
  });

  it("localizes structured dialog.end system notices and clears them on subsequent normal dialog", () => {
    const noticeState = chatStageReducer(emptyChatState, {
      event: {
        color: "#84C2D5",
        errorCode: "t2i_auth_failed",
        errorParams: { provider: "OpenAI", status: 401 },
        fullHtml: "<p><b>SYSTEM</b>：Failed to generate CG: OpenAI</p>",
        isSystem: true,
        messageKey: "chat.cg.generateFailedDetail",
        seq: 1,
        speaker: "SYSTEM",
        ts: 1,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });

    const zhT = (key: MessageKey, values?: MessageValues) => translateMessage("zh_CN", key, values);
    const jaT = (key: MessageKey, values?: MessageValues) => translateMessage("ja", key, values);
    const zhView = buildChatStageViewModel(noticeState, zhT);
    expect(zhView.layers.dialog).toBe(true);
    expect(zhView.dialogCharacterName).toBe("SYSTEM");
    expect(zhView.dialogHtml).toBeUndefined();
    expect(zhView.dialogText).toBe("CG 生成失败：OpenAI 图像生成鉴权失败（HTTP 401），请检查 API Key。");
    expect(buildChatStageViewModel(noticeState, jaT).dialogText).toBe(
      "CG の生成に失敗しました：OpenAI 画像生成の認証に失敗しました（HTTP 401）。API キーを確認してください。",
    );

    const hydrated = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "SYSTEM",
        dialogErrorCode: "t2i_auth_failed",
        dialogErrorParams: { provider: "OpenAI", status: 401 },
        dialogHtml: "<p><b>SYSTEM</b>：Failed to generate CG</p>",
        dialogMessageKey: "chat.cg.generateFailedDetail",
        dialogText: "SYSTEM：Failed to generate CG",
        eventSeq: 2,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "idle",
      },
      type: "hydrate",
    });
    expect(buildChatStageViewModel(hydrated, zhT).dialogText).toBe(
      "CG 生成失败：OpenAI 图像生成鉴权失败（HTTP 401），请检查 API Key。",
    );

    const nextDialog = chatStageReducer(noticeState, {
      event: {
        color: "#fff",
        fullHtml: "<p>Normal line</p>",
        isSystem: false,
        seq: 3,
        speaker: "Mio",
        ts: 3,
        type: "dialog.end",
        v: 1,
      },
      type: "event",
    });
    expect(nextDialog.dialogMessageKey).toBeUndefined();
    expect(nextDialog.dialogErrorCode).toBeUndefined();
    const nextView = buildChatStageViewModel(nextDialog, zhT);
    expect(nextView.dialogHtml).toBe("<p>Normal line</p>");
    expect(nextView.dialogText).toBe("Normal line");
  });

  it.each(["send-message", "submit-option"] as const)(
    "keeps %s optimistic submission when speakerless system notice snapshots or live events arrive",
    (source) => {
      const priorState = {
        ...emptyChatState,
        characterName: "Mio",
        dialogHtml: "<p><b>Mio</b>：Which route?</p>",
        dialogText: "Mio: Which route?",
        eventSeq: 10,
        options: ["Left", "Right"],
        userDisplayName: "Aoi",
      };
      const submittedText = source === "submit-option" ? "Left" : "hello";
      const submitted = chatStageReducer(priorState, {
        source,
        text: submittedText,
        type: "submitUserMessage",
      });

      // Live speakerless system notice (e.g., notify_tool_ready) must not wipe optimisticSubmission or hide dialog.
      const afterLiveNotice = chatStageReducer(submitted, {
        event: {
          color: "#84C2D5",
          fullHtml: "<p>Memory tool ready</p>",
          isSystem: true,
          messageKey: "chat.init.waitingForProgress",
          seq: 11,
          speaker: "",
          ts: 11,
          type: "dialog.end",
          v: 1,
        },
        type: "event",
      });
      expect(afterLiveNotice.eventSeq).toBe(11);
      expect(afterLiveNotice.optimisticSubmission?.text).toBe(submittedText);
      expect(afterLiveNotice.options).toEqual([]);
      expect(afterLiveNotice.dialogText).toBe(submittedText);
      expect(afterLiveNotice.isSystemDialog).toBeUndefined();

      // Reconnect/polling snapshot after the backend folds the speakerless notice keeps stale dialogue & options.
      const afterNoticeSnapshot = chatStageReducer(afterLiveNotice, {
        event: {
          seq: 12,
          snapshot: {
            characterName: "Mio",
            dialogHtml: "<p><b>Mio</b>：Which route?</p>",
            dialogText: "Mio: Which route?",
            eventSeq: 12,
            inputDraft: "",
            isSystemDialog: true,
            options: ["Left", "Right"],
            sprites: [],
            status: "generating",
            systemMessageText: "Memory tool ready",
            userDisplayName: "Aoi",
          },
          ts: 12,
          type: "snapshot",
          v: 1,
        },
        type: "event",
      });
      const preservedView = buildChatStageViewModel(afterNoticeSnapshot);
      expect(afterNoticeSnapshot.optimisticSubmission?.text).toBe(submittedText);
      expect(afterNoticeSnapshot.options).toEqual([]);
      expect(preservedView.layers.dialog).toBe(true);
      expect(preservedView.dialogCharacterName).toBe("Aoi");
      expect(preservedView.dialogText).toBe(submittedText);

      // Once an authoritative named reply snapshot arrives, optimisticSubmission clears cleanly.
      const afterReplySnapshot = chatStageReducer(afterNoticeSnapshot, {
        event: {
          seq: 13,
          snapshot: {
            characterName: "Mio",
            dialogHtml: "<p><b>Mio</b>：Opening the left gate.</p>",
            dialogText: "Mio: Opening the left gate.",
            eventSeq: 13,
            inputDraft: "",
            isSystemDialog: false,
            options: [],
            sprites: [],
            status: "speaking",
            userDisplayName: "Aoi",
          },
          ts: 13,
          type: "snapshot",
          v: 1,
        },
        type: "event",
      });
      expect(afterReplySnapshot.optimisticSubmission).toBeUndefined();
      expect(afterReplySnapshot.dialogText).toBe("Mio: Opening the left gate.");
    },
  );

  it("localizes hydrated command feedback snapshots across languages both with and without statusMessage", () => {
    const zhT = (key: MessageKey, values?: MessageValues) => translateMessage("zh_CN", key, values);
    const enT = (key: MessageKey, values?: MessageValues) => translateMessage("en", key, values);
    const jaT = (key: MessageKey, values?: MessageValues) => translateMessage("ja", key, values);

    const asrPausedWithStatus = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogMessageKey: "chat.command.asrPaused",
        dialogText: "Speech recognition paused.",
        eventSeq: 1,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "paused",
        statusMessage: "Speech recognition paused.",
      },
      type: "hydrate",
    });

    const zhPaused = buildChatStageViewModel(asrPausedWithStatus, zhT);
    expect(zhPaused.layers.dialog).toBe(false);
    expect(zhPaused.layers.notification).toBe(true);
    expect(zhPaused.notificationText).toBe("语音识别已暂停。");
    expect(buildChatStageViewModel(asrPausedWithStatus, enT).notificationText).toBe("Speech recognition paused.");
    expect(buildChatStageViewModel(asrPausedWithStatus, jaT).notificationText).toBe("音声認識を一時停止しました。");

    const optionSelectedWithoutStatus = chatStageReducer(emptyChatState, {
      snapshot: {
        characterName: "",
        dialogMessageKey: "chat.command.optionSelected",
        dialogMessageParams: { text: "Left" },
        dialogText: "Selected: Left",
        eventSeq: 2,
        inputDraft: "",
        options: [],
        sprites: [],
        status: "generating",
      },
      type: "hydrate",
    });

    const zhOption = buildChatStageViewModel(optionSelectedWithoutStatus, zhT);
    expect(zhOption.layers.dialog).toBe(false);
    expect(zhOption.layers.notification).toBe(true);
    expect(zhOption.notificationText).toBe("已选择：Left");
    expect(buildChatStageViewModel(optionSelectedWithoutStatus, enT).notificationText).toBe("Selected: Left");
    expect(buildChatStageViewModel(optionSelectedWithoutStatus, jaT).notificationText).toBe("選択：Left");
  });
});
