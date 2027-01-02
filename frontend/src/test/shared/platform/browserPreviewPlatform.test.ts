import { afterEach, describe, expect, it, vi } from "vitest";

import neonNightCityFrameDialogUrl from "../../../../../assets/chat_ui_themes/neon-night-city/frame-dialog.svg?url";
import neonNightCityPreviewUrl from "../../../../../assets/chat_ui_themes/neon-night-city/preview.png?url";
import ragingLoopSimplePreviewUrl from "../../../../../assets/chat_ui_themes/raging-loop-simple/preview.svg?url";
import hydrogenStarglassPreviewUrl from "../../../../../assets/chat_ui_themes/gemini-hydrogen-starglass/preview.png?url";
import kachouFuugetsuPreviewUrl from "../../../../../assets/chat_ui_themes/kachou-fuugetsu/preview.png?url";
import spiritronCommandPreviewUrl from "../../../../../assets/chat_ui_themes/spiritron-command/preview.png?url";
import werewolfMysteryPreviewUrl from "../../../../../assets/chat_ui_themes/werewolf-mystery/preview.png?url";
import windborneAdventurePreviewUrl from "../../../../../assets/chat_ui_themes/windborne-adventure/preview.png?url";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ChatStageEvent, TemplateLaunchSession } from "../../../shared/platform/types";

async function resolvePreview<T>(promise: Promise<T>, ms = 2_000) {
  await vi.advanceTimersByTimeAsync(ms);
  return promise;
}

function musicCoverConfig(workDir = "/tmp/music") {
  return {
    music_cover_ffmpeg_exe: sampleConfig.system_config.music_cover_ffmpeg_exe,
    music_cover_rvc_cmd_template: sampleConfig.system_config.music_cover_rvc_cmd_template,
    music_cover_rvc_device: sampleConfig.system_config.music_cover_rvc_device,
    music_cover_rvc_f0_method: sampleConfig.system_config.music_cover_rvc_f0_method,
    music_cover_rvc_filter_radius: sampleConfig.system_config.music_cover_rvc_filter_radius,
    music_cover_rvc_index_path: sampleConfig.system_config.music_cover_rvc_index_path,
    music_cover_rvc_index_rate: sampleConfig.system_config.music_cover_rvc_index_rate,
    music_cover_rvc_model_path: sampleConfig.system_config.music_cover_rvc_model_path,
    music_cover_rvc_model_version: sampleConfig.system_config.music_cover_rvc_model_version,
    music_cover_rvc_pitch: sampleConfig.system_config.music_cover_rvc_pitch,
    music_cover_rvc_protect: sampleConfig.system_config.music_cover_rvc_protect,
    music_cover_rvc_resample_sr: sampleConfig.system_config.music_cover_rvc_resample_sr,
    music_cover_rvc_rms_mix_rate: sampleConfig.system_config.music_cover_rvc_rms_mix_rate,
    music_cover_uvr_cmd_template: sampleConfig.system_config.music_cover_uvr_cmd_template,
    music_cover_work_dir: workDir,
    music_cover_yt_dlp_exe: sampleConfig.system_config.music_cover_yt_dlp_exe,
  };
}

function templateSession(overrides: Partial<TemplateLaunchSession> = {}): TemplateLaunchSession {
  return {
    background: "默认房间",
    effectNames: [],
    filenameStub: "",
    historyPath: "",
    initSpritePath: "",
    maxDialogItems: 0,
    maxSpeechChars: 0,
    roomId: "",
    scenario: "",
    selectedCharacters: ["Nanami"],
    system: "",
    templateFileDropdown: "default",
    useCg: false,
    useChoice: true,
    useCot: false,
    useEffect: true,
    useNarration: true,
    useStat: true,
    useTranslation: true,
    voiceLanguage: "ja",
    ...overrides,
  };
}

describe("browser preview platform chat themes", () => {
  it("previews replay through the normal snapshot, pauses in range and restores live presentation", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const live = await resolvePreview(platform.chat.getSnapshot());
    const plan = await resolvePreview(platform.chat.prepareReplay());
    const first = plan.entries[0];
    const last = plan.entries[plan.entries.length - 1];
    await platform.chat.startReplay(plan.id, first.key, last.key, false);
    await platform.chat.controlReplay(plan.id, { action: "pause" });
    const paused = await resolvePreview(platform.chat.getSnapshot());
    expect(paused.status).toBe("replaying");
    expect(paused.dialogText).toBe(first.body);
    expect(paused.replay?.index).toBe(0);
    await platform.chat.controlReplay(plan.id, { action: "seek", index: plan.entries.length - 1 });
    expect((await platform.chat.getReplay(plan.id)).snapshot.entries).toHaveLength(plan.entries.length);
    await platform.chat.controlReplay(plan.id, { action: "play" });
    await vi.advanceTimersByTimeAsync(60_000);
    const ended = await resolvePreview(platform.chat.getSnapshot());
    expect(ended.replay?.ended).toBe(true);
    await platform.chat.cancelReplay(plan.id);
    const restored = await resolvePreview(platform.chat.getSnapshot());
    expect(restored.replay).toBeNull();
    expect(restored.historyEntries).toEqual(live.historyEntries);
    expect(restored.dialogText).toBe(live.dialogText);
  });

  it("deletes one story version and all its chats while retaining other versions", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const generated = await platform.story.startGeneration({ synopsis: "A mystery" });
    const source = generated.draftPath!;
    const document = await platform.story.readDocument(source);
    const other = await platform.story.saveDocument(document);
    for (let index = 0; index < 2; index++) {
      await resolvePreview(platform.chat.launch(await platform.story.prepareLaunch(source)));
      await platform.story.startSession(source);
      await expect(platform.story.delete(source)).rejects.toThrow("先关闭");
      await resolvePreview(platform.chat.close());
    }
    await resolvePreview(platform.chat.launch(await platform.story.prepareLaunch(other.storyPath)));
    await platform.story.startSession(other.storyPath);
    expect(await platform.chat.listConversations()).toHaveLength(3);
    await platform.story.delete(source);
    expect((await platform.story.list()).map((item) => item.storyPath)).toEqual([other.storyPath]);
    expect(await platform.chat.listConversations()).toHaveLength(1);
    expect(await platform.chat.getCurrentConversation()).toMatchObject({ storyPath: other.storyPath });
    await expect(platform.story.readDocument(source)).rejects.toThrow();
  });
  it("keeps an existing story launch classified as story through attachment and reopening", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const generated = await platform.story.startGeneration({
      synopsis: "A mystery",
      options: { characters: ["Nanami"] },
    });
    const payload = await platform.story.prepareLaunch(generated.draftPath!);
    expect(payload.storyPath).toBe(generated.draftPath);
    await resolvePreview(platform.chat.launch(payload));
    const item = (await platform.chat.listConversations())[0];
    expect(item).toMatchObject({ kind: "story", storyPath: generated.draftPath });
    await platform.story.startSession(generated.draftPath!);
    await resolvePreview(platform.chat.close());
    await resolvePreview(platform.chat.launch(await platform.chat.prepareConversation(item.id)));
    expect(await platform.chat.getCurrentConversation()).toMatchObject({
      kind: "story",
      storyPath: generated.draftPath,
    });
  });
  it("keeps chat names separate and permits deleting only a closed conversation", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    await resolvePreview(
      platform.chat.launch({
        templateId: "template",
        templateName: "Template",
        conversationTitle: "Evening",
        characters: ["Nanami"],
        backgroundName: "",
        historyPath: "",
        resetHistory: true,
      }),
    );
    const [item] = await platform.chat.listConversations();
    expect(item.title).toBe("Evening");
    await expect(platform.chat.deleteConversation(item.id)).rejects.toThrow("Close this chat");
    expect(await platform.chat.listConversations()).toHaveLength(1);
    await resolvePreview(platform.chat.close());
    await platform.chat.deleteConversation(item.id);
    expect(await platform.chat.listConversations()).toEqual([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("resolves bundled chat theme frame assets to Vite URLs", () => {
    const platform = createBrowserPreviewPlatform();

    expect(platform.files.fileUrl("data/chat_ui_themes/neon-night-city/frame-dialog.svg")).toBe(
      neonNightCityFrameDialogUrl,
    );
    expect(platform.files.fileUrl("data/backgrounds/preview.png")).toBe("data/backgrounds/preview.png");
  });

  it("resolves bundled assets through a saved clone's base theme", async () => {
    const platform = createBrowserPreviewPlatform();
    const base = await platform.chat.getThemeManifest("neon-night-city");
    const manifest = { ...base, id: "neon-preview-custom", name: { en: "Neon Preview Custom" } };

    await platform.chat.saveTheme({ baseId: "neon-night-city", manifest });

    expect(platform.files.fileUrl("data/chat_ui_themes/neon-preview-custom/frame-dialog.svg")).toBe(
      neonNightCityFrameDialogUrl,
    );

    await platform.chat.saveTheme({
      baseId: "neon-preview-custom",
      manifest: { ...manifest, name: { en: "Updated Neon Preview Custom" } },
    });
    expect(platform.files.fileUrl("data/chat_ui_themes/neon-preview-custom/frame-dialog.svg")).toBe(
      neonNightCityFrameDialogUrl,
    );
  });

  it("tracks the lightweight runtime status across launch and close", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const initializationPhases: string[] = [];

    await expect(resolvePreview(platform.chat.getRuntimeStatus())).resolves.toEqual({
      chatProcessRunning: false,
      chatRuntimeClosing: false,
      state: "idle",
    });

    const launched = await resolvePreview(
      platform.chat.launch(
        {
          backgroundName: "榛樿鎴块棿",
          characters: ["Nanami"],
          historyPath: "/tmp/runtime-status.json",
          templateId: "default",
        },
        { onTaskUpdate: (task) => initializationPhases.push(task.phase) },
      ),
    );
    expect(launched).toMatchObject({ chatProcessRunning: true, chatRuntimeClosing: false });
    expect(initializationPhases).toEqual(["preparing", "tts", "memory", "completed"]);
    await expect(resolvePreview(platform.chat.getRuntimeStatus())).resolves.toEqual({
      chatProcessRunning: true,
      chatRuntimeClosing: false,
      state: "running",
    });

    await expect(platform.chat.close({ expectedSessionId: "another-session" })).rejects.toMatchObject({
      status: 409,
      errorCode: "chat_session_changed",
    });
    await expect(resolvePreview(platform.chat.getRuntimeStatus())).resolves.toMatchObject({ state: "running" });
    const closed = await resolvePreview(platform.chat.close({ expectedSessionId: launched.sessionId ?? "" }));
    expect(closed).toMatchObject({ chatProcessRunning: false, chatRuntimeClosing: false });
    await expect(resolvePreview(platform.chat.getRuntimeStatus())).resolves.toEqual({
      chatProcessRunning: false,
      chatRuntimeClosing: false,
      state: "idle",
    });
  });

  it("switches active theme and serves matching manifests and legacy payloads", async () => {
    const platform = createBrowserPreviewPlatform();

    await expect(platform.chat.getActiveThemeId()).resolves.toBe("windborne-adventure");

    const themes = await platform.chat.listThemes();
    expect(themes.map((theme) => theme.id)).toEqual([
      "windborne-adventure",
      "neon-night-city",
      "raging-loop-simple",
      "gemini-hydrogen-starglass",
      "spiritron-command",
      "kachou-fuugetsu",
      "werewolf-mystery",
    ]);
    expect(themes.map((theme) => theme.previewUrl)).toEqual([
      windborneAdventurePreviewUrl,
      neonNightCityPreviewUrl,
      ragingLoopSimplePreviewUrl,
      hydrogenStarglassPreviewUrl,
      spiritronCommandPreviewUrl,
      kachouFuugetsuPreviewUrl,
      werewolfMysteryPreviewUrl,
    ]);

    const windborneManifest = await platform.chat.getThemeManifest("windborne-adventure");
    expect(windborneManifest.version).toBe("1.0.3");
    expect(windborneManifest.tokens.global?.themeColor).toBe("#f3cf57");
    expect(windborneManifest.tokens.dialog?.chrome).toBe("none");
    expect(windborneManifest.tokens.input?.borderRadius).toBe("calc(var(--stage-input-height) / 2)");
    expect((windborneManifest.tokens as Record<string, unknown>).logs).toBeUndefined();

    const windborneTheme = await platform.chat.getTheme();
    expect(windborneTheme.themeColor).toBe("#f3cf57");
    expect(JSON.stringify(windborneTheme.raw)).toContain("rgba(0,0,0,0)");

    const neonManifest = await platform.chat.getThemeManifest("neon-night-city");
    expect(neonManifest.name.zh_CN).toBe("霓虹夜城");
    expect(neonManifest.tokens.dialog?.nameInputGapVh).toBe(20);
    expect(neonManifest.tokens.dialog?.offsetY).toBe(0);
    expect(neonManifest.tokens.dialog?.boxShadow).toContain("inset 0 1px 0");
    expect(neonManifest.version).toBe("1.3.5");
    expect(neonManifest.tokens.dialog?.backgroundImage).toBe("frame-dialog.svg");
    expect(neonManifest.tokens.dialog?.frameImage).toBeUndefined();
    expect(neonManifest.tokens.dialog?.backgroundSlice).toBe(28);
    expect(neonManifest.tokens.input?.frameImage).toBeUndefined();
    expect(neonManifest.tokens.options?.frameImage).toBeUndefined();
    expect(neonManifest.tokens.toolbar?.frameImage).toBeUndefined();
    expect(neonManifest.tokens.input?.layout).toBe("pill");
    expect(neonManifest.tokens.input?.maxWidthPx).toBe(700);
    expect(neonManifest.tokens.input?.boxShadow).toContain("0 14px 38px");
    expect(neonManifest.tokens.options?.widthPx).toBe(neonManifest.tokens.input?.maxWidthPx);
    expect(neonManifest.tokens.send?.borderRadius).toBe("50%");
    expect(neonManifest.tokens.toolbar?.boxShadow).toContain("inset 0 0 0 1px");
    await platform.chat.setActiveThemeId("neon-night-city");
    await expect(platform.chat.getActiveThemeId()).resolves.toBe("neon-night-city");
    await expect(platform.chat.getTheme()).resolves.toMatchObject({ themeColor: "#00f5ff" });

    const starglassManifest = await platform.chat.getThemeManifest("gemini-hydrogen-starglass");
    expect(starglassManifest.name.zh_CN).toBe("星海琉璃");
    expect(starglassManifest.author).toBe("Bumin");
    expect(starglassManifest.version).toBe("1.5.4");
    expect(starglassManifest.tokens.dialog?.backgroundImage).toBe("frame-dialog.svg");
    expect(starglassManifest.tokens.name?.backgroundImage).toBe("frame-name.svg");
    await platform.chat.setActiveThemeId("gemini-hydrogen-starglass");
    await expect(platform.chat.getActiveThemeId()).resolves.toBe("gemini-hydrogen-starglass");

    const ragingLoopManifest = await platform.chat.getThemeManifest("raging-loop-simple");
    expect(ragingLoopManifest.name.zh_CN).toBe("人狼村简易");
    expect(ragingLoopManifest.author).toBe("Shinsekai");
    expect(ragingLoopManifest.version).toBe("1.0.1");
    expect(ragingLoopManifest.preview).toBe("preview.svg");

    const werewolfManifest = await platform.chat.getThemeManifest("werewolf-mystery");
    expect(werewolfManifest.name.zh_CN).toBe("人狼之谜");
    expect(werewolfManifest.author).toBe("Bumin");
    expect(werewolfManifest.version).toBe("2.2.3");
    expect(werewolfManifest.preview).toBe("preview.png");
    await platform.chat.setActiveThemeId("werewolf-mystery");
    await expect(platform.chat.getActiveThemeId()).resolves.toBe("werewolf-mystery");

    const spiritronManifest = await platform.chat.getThemeManifest("spiritron-command");
    expect(spiritronManifest.version).toBe("1.0.2");
    expect(spiritronManifest.name.zh_CN).toBe("灵子指令");
    expect(spiritronManifest.tokens.global?.themeColor).toBe("#8eb9e8");
    expect(spiritronManifest.tokens.dialog?.frameImage).toBeUndefined();
    expect(spiritronManifest.tokens.dialog?.borderRadius).toBe("14px 14px 0 0");
    expect(spiritronManifest.tokens.name?.decoration).toBe("arrow-fade");
    expect(spiritronManifest.tokens.name?.frameImage).toBeUndefined();
    await platform.chat.setActiveThemeId("spiritron-command");
    await expect(platform.chat.getTheme()).resolves.toMatchObject({ themeColor: "#8eb9e8" });
  });

  it("adds uploaded preview themes as user themes and protects builtins from deletion", async () => {
    const platform = createBrowserPreviewPlatform();

    const uploaded = await platform.chat.uploadTheme(
      new File(["theme"], "mint-breeze.zip", { type: "application/zip" }),
    );
    expect(uploaded.id).toBe("mint-breeze");
    expect(uploaded.source).toBe("user");

    const themes = await platform.chat.listThemes();
    expect(themes.find((theme) => theme.id === "mint-breeze")?.source).toBe("user");

    await expect(platform.chat.deleteTheme("windborne-adventure")).rejects.toThrow("内置主题不能删除。");

    await platform.chat.deleteTheme("mint-breeze");
    const nextThemes = await platform.chat.listThemes();
    expect(nextThemes.find((theme) => theme.id === "mint-breeze")).toBeUndefined();
  });

  it("clones and updates user themes in browser preview mode", async () => {
    const platform = createBrowserPreviewPlatform();
    const base = await platform.chat.getThemeManifest("windborne-adventure");
    const manifest = {
      ...base,
      id: "windborne-custom",
      name: { ...base.name, en: "Windborne Custom" },
      tokens: {
        ...base.tokens,
        global: { ...base.tokens.global, themeColor: "#cc88ff" },
      },
    };

    await expect(platform.chat.saveTheme({ baseId: "windborne-adventure", manifest })).resolves.toMatchObject({
      id: "windborne-custom",
      source: "user",
    });
    await expect(platform.chat.getThemeManifest("windborne-custom")).resolves.toMatchObject({
      id: "windborne-custom",
      tokens: { global: { themeColor: "#cc88ff" } },
    });
    await expect(platform.chat.saveTheme({ baseId: "neon-night-city", manifest })).rejects.toThrow("windborne-custom");

    const updated = {
      ...manifest,
      tokens: {
        ...manifest.tokens,
        global: { ...manifest.tokens.global, themeColor: "#88ddff" },
      },
    };
    await platform.chat.saveTheme({ baseId: "windborne-custom", manifest: updated });
    await expect(platform.chat.getThemeManifest("windborne-custom")).resolves.toMatchObject({
      tokens: { global: { themeColor: "#88ddff" } },
    });

    await expect(platform.chat.saveTheme({ baseId: "windborne-adventure", manifest: base })).rejects.toThrow();

    const uploadedAsset = await platform.chat.uploadThemeAsset(
      "windborne-custom",
      new File(["png"], "panel.png", { type: "image/png" }),
      "assets/panel.png",
    );
    expect(uploadedAsset).toMatchObject({ kind: "image", path: "assets/panel.png" });
    const listedAssets = await platform.chat.listThemeAssets("windborne-custom");
    expect(listedAssets.map((item) => item.path)).toContain("assets/panel.png");
    const exportedTheme = await platform.chat.exportTheme("windborne-custom");
    expect(exportedTheme.path).toContain("windborne-custom");
    await platform.chat.deleteThemeAsset("windborne-custom", "assets/panel.png");
    await expect(platform.chat.deleteThemeAsset("windborne-custom", "assets/missing.png")).rejects.toThrow();
  });

  it("advances option and message commands through preview runtime states", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const seenStatuses: string[] = [];
    const unsubscribe = platform.chat.subscribe((snapshot) => {
      seenStatuses.push(snapshot.status);
    });

    const optionPromise = platform.chat.command({ payload: "继续", type: "submit-option" });
    await vi.advanceTimersByTimeAsync(120);
    const optionSnapshot = await optionPromise;
    expect(optionSnapshot.status).toBe("generating");
    expect(optionSnapshot.options).toEqual([]);

    await vi.advanceTimersByTimeAsync(650);
    const afterOptionPromise = platform.chat.getSnapshot();
    await vi.advanceTimersByTimeAsync(120);
    const afterOption = await afterOptionPromise;
    expect(afterOption.status).toBe("idle");
    expect(afterOption.dialogText).toContain("已选择");

    const sendPromise = platform.chat.command({ payload: "你好", type: "send-message" });
    await vi.advanceTimersByTimeAsync(120);
    const sendingSnapshot = await sendPromise;
    expect(sendingSnapshot.status).toBe("streaming");
    expect(sendingSnapshot.characterName).toBe("你");
    expect(sendingSnapshot.dialogText).toBe("你好");
    expect(sendingSnapshot.inputDraft).toBe("");

    await vi.advanceTimersByTimeAsync(700);
    expect(seenStatuses).toContain("speaking");

    await vi.advanceTimersByTimeAsync(700);
    const finalSnapshotPromise = platform.chat.getSnapshot();
    await vi.advanceTimersByTimeAsync(120);
    const finalSnapshot = await finalSnapshotPromise;
    expect(finalSnapshot.status).toBe("idle");
    expect(finalSnapshot.characterName).toBe("Nanami");
    expect(finalSnapshot.dialogText).toBe("收到：你好");

    unsubscribe();
  });

  it("previews chat turn settings and pending stacked messages", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const events: ChatStageEvent[] = [];
    const unsubscribe = platform.chat.subscribeEvents((event) => events.push(event));

    const settingsPromise = platform.chat.command({
      payload: { batchEnabled: true, batchIdleSeconds: 8, interruptEnabled: false },
      type: "update-turn-options",
    });
    await vi.advanceTimersByTimeAsync(120);
    const settings = await settingsPromise;
    expect(settings.turnOptions).toEqual({
      batchEnabled: true,
      batchIdleSeconds: 8,
      interruptEnabled: false,
    });
    expect(events.at(-1)?.type).toBe("chat.turn.state");
    expect(events.at(-1)).toMatchObject({
      options: { batchEnabled: true, batchIdleSeconds: 8, interruptEnabled: false },
    });

    const sendPromise = platform.chat.command({ payload: "first fragment", type: "send-message" });
    await vi.advanceTimersByTimeAsync(120);
    const pending = await sendPromise;
    expect(pending.turnState).toMatchObject({
      enabled: true,
      pendingCount: 1,
      pendingMessages: ["first fragment"],
      remainingSeconds: 8,
      scheduled: true,
    });
    expect(events.at(-1)?.type).toBe("chat.turn.state");

    const optionPromise = platform.chat.command({ payload: "second fragment", type: "submit-option" });
    await vi.advanceTimersByTimeAsync(120);
    const optionPending = await optionPromise;
    expect(optionPending.status).toBe("idle");
    expect(optionPending.turnState).toMatchObject({
      pendingCount: 2,
      pendingMessages: ["first fragment", "second fragment"],
      scheduled: true,
    });

    const flushPromise = platform.chat.command({ type: "flush-input-batch" });
    await vi.advanceTimersByTimeAsync(120);
    expect((await flushPromise).turnState).toMatchObject({ pendingCount: 0, pendingMessages: [] });
    expect(events.at(-1)?.type).toBe("chat.turn.state");
    unsubscribe();
  });

  it("renders structured attachment payloads in browser preview chat", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();

    const sendPromise = platform.chat.command({
      payload: {
        attachments: [
          { kind: "image", name: "scene.png", path: "D:/attachments/scene.png" },
          { kind: "file", name: "notes.txt", path: "D:/attachments/notes.txt" },
        ],
        text: "Inspect these",
      },
      type: "send-message",
    });
    await vi.advanceTimersByTimeAsync(120);
    const sending = await sendPromise;

    expect(sending.dialogText).toBe("Inspect these\n[image: scene.png] [file: notes.txt]");
    expect(sending.historyEntries?.at(-1)?.text).toContain("[image: scene.png] [file: notes.txt]");
    await vi.advanceTimersByTimeAsync(1_400);
  });

  it("clears closed-session markers when preview realtime commands resume interaction", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const seenSnapshots: Array<{ notificationText?: string; sessionClosedReason?: string; status: string }> = [];
    const unsubscribe = platform.chat.subscribe((snapshot) => {
      seenSnapshots.push({
        notificationText: snapshot.notificationText,
        sessionClosedReason: snapshot.sessionClosedReason,
        status: snapshot.status,
      });
    });

    const closePromise = platform.chat.close();
    await vi.advanceTimersByTimeAsync(120);
    const closedSnapshot = await closePromise;
    expect(closedSnapshot.sessionClosedReason).toBe("聊天会话已结束。");
    expect(closedSnapshot.notificationText).toBe("聊天会话已结束。");

    const resumePromise = platform.chat.command({ type: "resume-asr" });
    await vi.advanceTimersByTimeAsync(120);
    const resumedSnapshot = await resumePromise;

    expect(resumedSnapshot.status).toBe("listening");
    expect(resumedSnapshot.sessionClosedReason).toBe("");
    expect(resumedSnapshot.notificationText).toBe("");
    expect(
      seenSnapshots.some(
        (snapshot) =>
          snapshot.status === "idle" &&
          snapshot.sessionClosedReason === "聊天会话已结束。" &&
          snapshot.notificationText === "聊天会话已结束。",
      ),
    ).toBe(true);
    expect(
      seenSnapshots.some(
        (snapshot) =>
          snapshot.status === "listening" && snapshot.sessionClosedReason === "" && snapshot.notificationText === "",
      ),
    ).toBe(true);

    unsubscribe();
  });

  it("mutates preview background and effect assets with import, upload, tag, and delete flows", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();

    const backgrounds = await resolvePreview(platform.backgrounds.list());
    const backgroundName = backgrounds[0].name;

    const uploadedImages = await resolvePreview(
      platform.backgrounds.uploadImages({
        bgTags: backgrounds[0].bg_tags,
        name: backgroundName,
        paths: ["/tmp/day.png", "/tmp/night.png"],
      }),
    );
    expect(uploadedImages.sprites.map((sprite) => sprite.path)).toEqual(
      expect.arrayContaining(["/tmp/day.png", "/tmp/night.png"]),
    );
    expect(uploadedImages.bg_tags).toContain("场景 2");

    const taggedImages = await resolvePreview(
      platform.backgrounds.saveImageTags({ bgTags: "场景 1：白天\n场景 2：夜晚\n", name: backgroundName }),
    );
    expect(taggedImages.bg_tags).toContain("夜晚");

    const afterImageDelete = await resolvePreview(platform.backgrounds.deleteImage(backgroundName, 1));
    expect(afterImageDelete.sprites.some((sprite) => sprite.path === "/tmp/day.png")).toBe(false);

    const uploadedBgm = await resolvePreview(
      platform.backgrounds.uploadBgm({
        bgmTags: backgrounds[0].bgm_tags,
        name: backgroundName,
        paths: ["/tmp/rain.ogg"],
      }),
    );
    expect(uploadedBgm.bgm_list).toContain("/tmp/rain.ogg");

    const taggedBgm = await resolvePreview(
      platform.backgrounds.saveBgmTags({ bgmTags: "音乐 1：安静\n音乐 2：雨声\n", name: backgroundName }),
    );
    expect(taggedBgm.bgm_tags).toContain("雨声");

    const afterBgmDelete = await resolvePreview(platform.backgrounds.deleteBgm(backgroundName, 1));
    expect(afterBgmDelete.bgm_list).not.toContain("/tmp/rain.ogg");

    const savedBackground = await resolvePreview(
      platform.backgrounds.save({ ...backgrounds[0], name: "Preview Room", sprite_prefix: "" }, backgroundName),
    );
    expect(savedBackground.sprite_prefix).toBe("temp");
    expect(await resolvePreview(platform.backgrounds.export(savedBackground.name))).toContain("Preview Room.bg");

    const importedBackgrounds = await resolvePreview(platform.backgrounds.import(["/packs/imported.bg"]));
    expect(importedBackgrounds[0].sprite_prefix).toBe("imported_bg");
    await resolvePreview(platform.backgrounds.deleteAllImages(savedBackground.name));
    await resolvePreview(platform.backgrounds.deleteAllBgm(savedBackground.name));
    await resolvePreview(platform.backgrounds.delete(savedBackground.name));
    await expect(platform.backgrounds.deleteImage("missing", 0)).rejects.toThrow("背景图片不存在");
    await expect(platform.backgrounds.deleteAllBgm("missing")).rejects.toThrow("背景组不存在");

    const effects = await resolvePreview(platform.effects.list());
    const effectName = effects[0].name;
    const savedEffect = await resolvePreview(platform.effects.save({ ...effects[0], name: "Thunder" }, effectName));
    expect(savedEffect.name).toBe("Thunder");

    const uploadedAudio = await resolvePreview(
      platform.effects.uploadAudio({
        audioTags: "特效 1：雷声\n",
        name: "Thunder",
        paths: ["/tmp/thunder.wav", "/tmp/rain.wav"],
      }),
    );
    expect(uploadedAudio.audio_list).toEqual(["/tmp/thunder.wav", "/tmp/rain.wav"]);
    expect(uploadedAudio.audio_tags).toContain("特效 2");

    const taggedAudio = await resolvePreview(
      platform.effects.saveAudioTags({ audioTags: "特效 1：雷声\n特效 2：雨声\n", name: "Thunder" }),
    );
    expect(taggedAudio.audio_tags).toContain("雨声");

    const afterAudioDelete = await resolvePreview(platform.effects.deleteAudio("Thunder", 0));
    expect(afterAudioDelete.audio_list).toEqual(["/tmp/rain.wav"]);

    const clearedAudio = await resolvePreview(platform.effects.deleteAllAudio("Thunder"));
    expect(clearedAudio.audio_list).toEqual([]);

    const importedEffects = await resolvePreview(platform.effects.import([new File(["ef"], "wind.ef")]));
    expect(importedEffects[0].name).toBe("wind");
    expect(await resolvePreview(platform.effects.export("Thunder"))).toContain("Thunder.ef");
    await resolvePreview(platform.effects.delete("Thunder"));
    await expect(platform.effects.deleteAudio("missing", 0)).rejects.toThrow("特效音频不存在");
    await expect(platform.effects.saveAudioTags({ audioTags: "", name: "missing" })).rejects.toThrow("特效方案不存在");
  });

  it("keeps reference framing when planning sprites and uses full body only without a reference", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const input = { name: "Mika", setting: "Cheerful", count: 1, requirements: "", referenceImage: "half-body.png" };
    const referencePlan = await resolvePreview(platform.characters.planSprites(input));
    const referencePrompt = referencePlan.items[0].prompt;
    expect(referencePrompt).toContain("reference image's exact framing, crop");
    expect(referencePrompt).toContain("locked-off static camera");
    expect(referencePrompt).not.toContain("full body");
    expect(referencePrompt).not.toContain("full scene");

    const textPlan = await resolvePreview(platform.characters.planSprites({ ...input, referenceImage: "" }));
    expect(textPlan.items[0].prompt).toContain("full body, full scene");
    expect(textPlan.items[0].prompt).toContain("locked-off static camera");
  });

  it("mutates preview characters, sprite voices, and memories", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();

    const characters = await resolvePreview(platform.characters.list());
    const character = characters[0];
    await resolvePreview(
      platform.templates.saveSession(templateSession({ selectedCharacters: [character.name, "Other"] })),
    );
    const saved = await resolvePreview(
      platform.characters.save({ ...character, color: "", name: "Mika", sprite_prefix: "" }, character.name),
    );
    expect(saved.color).toBe("#d07d7d");
    expect(saved.sprite_prefix).toBe("temp");
    expect((await resolvePreview(platform.templates.getSession()))?.selectedCharacters).toEqual(["Mika", "Other"]);

    const copy = await resolvePreview(platform.characters.save({ ...saved, id: undefined, name: "Nana" }));
    expect(copy.id).toBeTruthy();
    expect(copy.id).not.toBe(saved.id);
    await expect(platform.characters.save({ ...copy, name: "Mika" }, "Nana")).rejects.toThrow("名称");

    const withSprites = await resolvePreview(
      platform.characters.uploadSprites({
        emotionTags: "立绘 1：微笑\n",
        name: "Mika",
        paths: ["/tmp/happy.png", "/tmp/sad.png"],
      }),
    );
    expect(withSprites.sprites.map((sprite) => sprite.path)).toContain("data/sprite/temp/happy.png");

    const scaled = await resolvePreview(platform.characters.saveSpriteScale("Mika", 1.25));
    expect(scaled.sprite_scale).toBe(1.25);

    const tagged = await resolvePreview(platform.characters.saveEmotionTags("Mika", "立绘 1：开心\n"));
    expect(tagged.emotion_tags).toContain("开心");

    const withVoice = await resolvePreview(
      platform.characters.uploadSpriteVoice({
        name: "Mika",
        spriteIndex: 0,
        voicePath: "/tmp/voice.wav",
        voiceText: "hello",
      }),
    );
    expect(withVoice.sprites[0].voice_path).toBe("/tmp/voice.wav");

    const voiceText = await resolvePreview(platform.characters.saveSpriteVoiceText("Mika", 0, "updated"));
    expect(voiceText.sprites[0].voice_text).toBe("updated");

    const voiceType = await resolvePreview(platform.characters.saveSpriteVoiceType("Mika", 0, "reference"));
    expect(voiceType.sprites[0].voice_type).toBe("reference");

    const voiceDeleted = await resolvePreview(platform.characters.deleteSpriteVoice("Mika", 0));
    expect(voiceDeleted.sprites[0].voice_path).toBe("");

    const spriteDeleted = await resolvePreview(platform.characters.deleteSprite("Mika", 0));
    expect(spriteDeleted.sprites).toHaveLength(2);

    const memories = await resolvePreview(platform.characters.listMemories("Mika"));
    expect(memories.count).toBe(1);
    const remembered = await resolvePreview(platform.characters.remember("Mika", "likes tea"));
    expect(remembered.memories.some((memory) => memory.memory === "likes tea")).toBe(true);
    const memoryImportPreview = await resolvePreview(
      platform.characters.previewMemoryImport("Mika", [new File(["User: hello\nMika: hi"], "history.json")]),
    );
    expect(memoryImportPreview.estimatedTotalTokens).toBeGreaterThan(0);
    expect(memoryImportPreview.files[0].kind).toBe("json");
    const memoryImportPhases: string[] = [];
    const importedHistory = new File(["User: hello\nMika: hi"], "history.json");
    const memoryImport = await resolvePreview(
      platform.characters.importMemories("Mika", [importedHistory], {
        onTaskUpdate: (task) => memoryImportPhases.push(task.phase),
      }),
    );
    expect(memoryImport.savedCount).toBe(1);
    expect(memoryImportPhases).toEqual(["preparing", "extracting", "completed"]);
    const afterMemoryDelete = await resolvePreview(platform.characters.deleteMemory("Mika", remembered.memories[0].id));
    expect(afterMemoryDelete.count).toBe(2);

    const generated = await resolvePreview(platform.characters.generateSetting({ name: "Mika", setting: "" }));
    expect(generated.characterSetting).toContain("Mika");
    const translated = await resolvePreview(
      platform.characters.translateFields({ characterSetting: "setting", emotionTags: "tags", name: "Mika" }),
    );
    expect(translated).toEqual({ characterSetting: "setting", emotionTags: "tags", name: "Mika" });
    expect(await resolvePreview(platform.characters.export("Mika"))).toContain("Mika.char");

    const imported = await resolvePreview(platform.characters.import(["/characters/hero.char"]));
    expect(imported[0].sprite_prefix).toBe("hero_char");
    const cleared = await resolvePreview(platform.characters.deleteAllSprites("Mika"));
    expect(cleared.sprites).toEqual([]);
    await resolvePreview(platform.characters.delete("Mika"));

    await expect(platform.characters.saveEmotionTags("", "tags")).rejects.toThrow("请先选择或创建角色");
    await expect(platform.characters.deleteSpriteVoice("missing", 0)).rejects.toThrow("立绘不存在");
  });

  it("serves preview config, file browsing, logs, music-cover, runtime, and tool tasks", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    vi.spyOn(window, "open").mockImplementation(() => null);
    const taskUpdates: string[] = [];
    const options = {
      onTaskUpdate: (task: { phase: string }) => {
        taskUpdates.push(task.phase);
      },
    };

    const config = await resolvePreview(platform.config.get());
    expect(config.system_config.voice_language).toBe("ja");
    const api = await resolvePreview(platform.config.saveApi({ ...config.api_config, llm_provider: "ChatGPT" }));
    expect(api.llm_provider).toBe("ChatGPT");
    const system = await resolvePreview(platform.config.saveSystem({ ...config.system_config, voice_language: "en" }));
    expect(system.voice_language).toBe("en");
    expect((await resolvePreview(platform.config.detectNetworkProxy())).source).toBe("browser-preview");
    expect((await resolvePreview(platform.config.getTtsBundleRecommendation())).kind).toBe("gptso");
    const bundle = await resolvePreview(platform.config.downloadTtsBundle({ kind: "genie" }, options), 1_000);
    expect(bundle.provider).toBe("genie-tts");
    expect(taskUpdates).toEqual(expect.arrayContaining(["download", "extract", "completed"]));
    expect((await resolvePreview(platform.config.cancelTtsBundleDownload("task-1"))).status).toBe("cancelled");
    const modelRef = { assetId: "asr.faster-whisper", variant: "small" };
    expect((await resolvePreview(platform.modelAssets.status(modelRef))).cached).toBe(false);
    const downloadedModel = await resolvePreview(platform.modelAssets.download(modelRef, options), 1_000);
    expect(downloadedModel).toMatchObject({ cached: true, downloaded: true, variant: "small" });
    expect((await resolvePreview(platform.modelAssets.status(modelRef))).cached).toBe(true);
    await resolvePreview(platform.config.saveSystem({ ...system, asr_whisper_model_size: "owner/custom-whisper" }));
    expect(
      await resolvePreview(platform.modelAssets.status({ assetId: "asr.faster-whisper", configured: true })),
    ).toMatchObject({ repoId: "owner/custom-whisper", variant: "owner/custom-whisper" });
    for (const localModel of ["~/models/whisper", "models/whisper/local", String.raw`models\whisper`, "models/"]) {
      await resolvePreview(platform.config.saveSystem({ ...system, asr_whisper_model_size: localModel }));
      expect(
        await resolvePreview(platform.modelAssets.status({ assetId: "asr.faster-whisper", configured: true })),
      ).toMatchObject({
        cached: true,
        downloadable: false,
        path: localModel,
        source: "local",
        variant: localModel,
      });
    }
    await expect(
      platform.config.fetchLlmModels({
        apiKey: "sk-test",
        baseUrl: "https://api.example.test/v1",
        provider: "Deepseek",
      }),
    ).rejects.toThrow("Python bridge");
    await expect(
      platform.config.testLlmConnection({
        apiKey: "sk-test",
        baseUrl: "https://api.example.test/v1",
        model: "deepseek-chat",
        provider: "Deepseek",
      }),
    ).rejects.toThrow("LLM 连通检测");
    await expect(platform.config.testComfyuiConnection({ baseUrl: "http://localhost:8188" })).rejects.toThrow(
      "ComfyUI 连通检测",
    );

    const root = await resolvePreview(platform.files.browse({ path: "/" }));
    await expect(platform.files.openT2iWorkflowFolder()).rejects.toMatchObject({ errorCode: "local_app_required" });
    expect(root.entries.map((entry) => entry.name)).toContain("home");
    const fallback = await resolvePreview(platform.files.browse({ path: "/does/not/exist" }));
    expect(fallback.cwd).toBe("/home/shinsekai/project");
    expect(await resolvePreview(platform.files.thumbnailBatch!(["/tmp/a.png", ""], {}))).toEqual({
      "/tmp/a.png": "/tmp/a.png",
    });
    expect(platform.files.thumbnailUrl("/tmp/a.png")).toBe("/tmp/a.png");
    await resolvePreview(platform.files.openExternal("https://example.test"));
    expect(window.open).toHaveBeenCalledWith("https://example.test", "_blank", "noopener,noreferrer");

    const defaultLog = await resolvePreview(platform.logs.getDefault());
    expect(defaultLog.content).toContain("Preview mode");
    expect((await resolvePreview(platform.logs.list())).files[0].relativePath).toContain("preview.log");
    const manualLog = new File(["hello"], "manual.log") as File & { text: () => Promise<string> };
    Object.defineProperty(manualLog, "text", { configurable: true, value: vi.fn().mockResolvedValue("hello") });
    const importedFileLog = await resolvePreview(platform.logs.import([manualLog]));
    expect(importedFileLog.content).toBe("hello");
    const importedPathLog = await resolvePreview(platform.logs.import(["/tmp/runtime.log"]));
    expect(importedPathLog.name).toBe("runtime.log");
    expect((await resolvePreview(platform.logs.exportDiagnostics())).downloadUrl).toContain("diagnostics");

    expect((await resolvePreview(platform.runtime.installMissingDependency({ moduleName: "demo" }))).moduleName).toBe(
      "demo",
    );

    const musicConfig = await resolvePreview(platform.musicCover.saveConfig(musicCoverConfig("/tmp/music")));
    expect(musicConfig.systemConfig.music_cover_work_dir).toBe("/tmp/music");
    expect((await resolvePreview(platform.musicCover.search({ query: "song", source: "youtube" }))).log).toContain(
      "song",
    );
    const runResult = await resolvePreview(
      platform.musicCover.run({ pickIndex: 1, query: "song", skipRvc: true, source: "youtube" }, options),
      1_000,
    );
    expect(runResult.audioPath).toContain("final_mix.wav");

    expect(
      (
        await resolvePreview(
          platform.tools.cropSprites({ inputDir: "/tmp/sprites", outputDir: "", ratio: 0.55 }, options),
          1_000,
        )
      ).outputDir,
    ).toContain("cropped_upper_0.55");
    expect(
      (await resolvePreview(platform.tools.generateSpritePrompts({ characterName: "Mika", count: 2 }, options), 1_000))
        .prompts,
    ).toHaveLength(2);
    expect(
      (
        await resolvePreview(
          platform.tools.generateSprites(
            { characterName: "Mika", outputDir: "", prompts: ["a", "b"], referenceImage: "/tmp/ref.png" },
            options,
          ),
          1_000,
        )
      ).files,
    ).toHaveLength(2);
    expect(
      (
        await resolvePreview(
          platform.tools.removeSpriteBackground({ inputDir: "/tmp/sprites", outputDir: "" }, options),
          1_000,
        )
      ).outputDir,
    ).toContain("removed_backgrounds");
  });

  it("manages preview plugins, MCP config, template sessions, and update tasks", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const progressPhases: string[] = [];
    const options = {
      onTaskUpdate: (task: { phase: string }) => {
        progressPhases.push(task.phase);
      },
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    expect((await resolvePreview(platform.plugins.catalog())).map((item) => item.id)).toContain("vision-demo");
    const installed = await resolvePreview(platform.plugins.install("vision-demo", options), 1_500);
    expect(installed.id).toBe("vision-demo");
    expect(progressPhases).toEqual(expect.arrayContaining(["download", "pip", "completed"]));
    expect((await resolvePreview(platform.plugins.list())).some((plugin) => plugin.id === "vision-demo")).toBe(true);
    expect((await resolvePreview(platform.plugins.getUi("vision-demo"))).pages[0].title).toBe("预览设置");
    expect((await resolvePreview(platform.plugins.setEnabled("vision-demo", false))).enabled).toBe(false);
    expect(
      (await resolvePreview(platform.plugins.runUiAction("vision-demo", "settings-0", "save", { enabled: true })))
        .message,
    ).toContain("save");
    expect(
      (await resolvePreview(platform.plugins.saveUiConfig("vision-demo", "settings-0", { enabled: true }))).page.values,
    ).toEqual({ enabled: true });
    const scanned = await resolvePreview(platform.plugins.scanLocal({ path: "/plugins/my-plugin" }));
    expect(scanned.entry).toContain("my_plugin");

    const invalidSubmission = await resolvePreview(
      platform.plugins.validateSubmission({ author: "", desc: "x", display_name: "", repo: "bad", tags: [] }),
    );
    expect(invalidSubmission.ok).toBe(false);

    const submission = {
      author: "A",
      desc: "Useful plugin",
      display_name: "Useful",
      lowest_shinsekai_version: ">=0.2.0",
      repo: "https://github.com/example/useful.git",
      social_link: " https://example.test ",
      tags: [" tools ", "ai"],
    };
    const validSubmission = await resolvePreview(platform.plugins.validateSubmission(submission));
    expect(validSubmission.submission?.repo).toBe("https://github.com/example/useful");
    expect((await resolvePreview(platform.plugins.buildSubmissionIssueUrl(submission))).issueUrl).toContain(
      "PLUGIN_PUBLISH",
    );
    expect((await resolvePreview(platform.plugins.copySubmissionJson(submission))).clipboardText).toContain("Useful");
    await expect(platform.plugins.buildSubmissionIssueUrl({ ...submission, repo: "bad" })).rejects.toThrow("repo");

    expect(await resolvePreview(platform.plugins.repoTags("repo"))).toContain("v1.0.0");
    expect(await resolvePreview(platform.plugins.appUpdateTags())).toContain("v1.0.0");
    expect((await resolvePreview(platform.plugins.appUpdateInfo())).version).toBe("preview");
    expect(
      (await resolvePreview(platform.plugins.appUpdateRun({ refKind: "tag", tagName: "v1.0.0" }, options), 1_000))
        .message,
    ).toContain("v1.0.0");
    expect((await resolvePreview(platform.plugins.uninstall("vision-demo"))).message).toContain("已卸载");
    await expect(platform.plugins.getUi("missing")).rejects.toThrow("插件不存在");

    const mcpConfig = await resolvePreview(platform.mcp.getConfig());
    expect(mcpConfig.enabled).toBe(true);
    expect(await resolvePreview(platform.mcp.openConfigFile())).toContain("mcp.yaml");
    expect((await resolvePreview(platform.mcp.previewTools(mcpConfig, options), 1_000))[0].registered_name).toBe(
      "demo_search",
    );
    const savedMcp = await resolvePreview(platform.mcp.saveAndApply({ ...mcpConfig, enabled: false }, options), 1_000);
    expect(savedMcp.enabled).toBe(false);

    const generated = await resolvePreview(
      platform.templates.generate({
        backgroundName: "默认房间",
        characters: ["Nanami"],
        name: "Scene",
        voiceLanguage: "en",
      }),
      1_000,
    );
    expect(generated.scenario).toContain("Nanami");
    const savedTemplate = await resolvePreview(platform.templates.save({ ...generated, id: "", name: "Scene" }));
    expect(savedTemplate.path).toContain("Scene.txt");
    expect((await resolvePreview(platform.templates.list())).some((template) => template.name === "Scene")).toBe(true);
    expect(await resolvePreview(platform.templates.getSession())).toBeNull();
    await resolvePreview(
      platform.templates.saveSession(
        templateSession({
          historyPath: "/tmp/history.json",
          templateFileDropdown: "Scene",
        }),
      ),
    );
    expect((await resolvePreview(platform.templates.getSession()))?.historyPath).toBe("/tmp/history.json");

    const task = await platform.tasks.get("task-1");
    expect(task.status).toBe("succeeded");
  });

  it("handles preview chat history, launch, and event commands", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const events: string[] = [];
    const unsubscribeEvents = platform.chat.subscribeEvents((event) => {
      events.push(event.type);
    });

    expect((await resolvePreview(platform.chat.getHistory())).some((entry) => entry.role === "user")).toBe(true);
    expect((await resolvePreview(platform.chat.command({ type: "pause-asr" }))).status).toBe("paused");
    expect((await resolvePreview(platform.chat.command({ type: "resume-asr" }))).status).toBe("listening");
    expect(
      (await resolvePreview(platform.chat.command({ payload: "en", type: "change-voice-language" }))).voiceLanguage,
    ).toBe("en");
    expect((await resolvePreview(platform.chat.command({ type: "dialog-advance" }))).status).toBe("idle");
    expect((await resolvePreview(platform.chat.command({ type: "skip-speech" }))).status).toBe("idle");
    expect((await resolvePreview(platform.chat.command({ type: "open-history" }))).openedPath).toContain("preview");
    expect((await resolvePreview(platform.chat.command({ type: "copy-history" }))).clipboardText).toContain("Nanami");

    const reverted = await resolvePreview(platform.chat.command({ payload: 0, type: "revert-history" }));
    expect(reverted.historyEntries?.at(-1)?.role).toBe("system");

    const cleared = await resolvePreview(platform.chat.command({ type: "clear-history" }));
    expect(cleared.historyEntries).toEqual([]);

    const launched = await resolvePreview(
      platform.chat.launch({
        backgroundName: "默认房间",
        characters: ["Nanami"],
        historyPath: "/tmp/session.json",
        templateId: "default",
        templateName: "Default",
      }),
    );
    expect(launched.statusMessage).toContain("/tmp/session.json");

    await resolvePreview(
      platform.templates.saveSession(
        templateSession({
          historyPath: "/tmp/resume.json",
          templateFileDropdown: "default",
        }),
      ),
    );
    const resumed = await resolvePreview(platform.chat.resumeLast());
    expect(resumed.statusMessage).toContain("/tmp/resume.json");
    expect(resumed).toMatchObject({
      chatProcessRunning: true,
      chatRuntimeClosing: false,
      sessionClosedReason: "",
    });

    expect(events).toContain("snapshot");
    unsubscribeEvents();
  });

  it("isolates quick-restart history and resumes the confirmed preview path", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const previousHistoryPath = "/tmp/previous.json";
    await resolvePreview(
      platform.templates.saveSession(
        templateSession({
          historyPath: previousHistoryPath,
          templateFileDropdown: "default",
        }),
      ),
    );

    const launched = await resolvePreview(
      platform.chat.launch({
        backgroundName: "默认房间",
        characters: ["Nanami"],
        historyPath: previousHistoryPath,
        resetHistory: true,
        templateId: "default",
        templateName: "Default",
      }),
    );

    expect(launched.historyPath).toMatch(/^\/tmp\/previous-quick-restart-\d+$/);
    expect(launched.historyPath).not.toBe(previousHistoryPath);
    expect((await resolvePreview(platform.templates.getSession()))?.historyPath).toBe(launched.historyPath);

    const resumed = await resolvePreview(platform.chat.resumeLast());
    expect(resumed.historyPath).toBe(launched.historyPath);
  });

  it("resumes the started chat even when another one was set up but not started", async () => {
    vi.useFakeTimers();
    const platform = createBrowserPreviewPlatform();
    const [first] = await resolvePreview(platform.characters.list());
    const second = await resolvePreview(platform.characters.save({ ...structuredClone(first), id: "", name: "Mika" }));
    await resolvePreview(
      platform.templates.saveSession(templateSession({ background: "", selectedCharacters: [first.name] })),
    );
    const launched = await resolvePreview(
      platform.chat.launch({
        backgroundName: "",
        characters: [first.name],
        historyPath: "/tmp/first",
        templateId: "default",
        templateName: "Default",
      }),
    );
    await resolvePreview(platform.templates.saveSetupDraft(templateSession({ selectedCharacters: [second.name] })));

    const resumed = await resolvePreview(platform.chat.resumeLast());
    expect(resumed).toMatchObject({ characterName: first.name, historyPath: launched.historyPath });

    await resolvePreview(
      platform.characters.save({ ...structuredClone(first), name: `${first.name} renamed` }, first.name),
    );
    const afterRename = await resolvePreview(platform.chat.resumeLast());
    expect(afterRename.characterName).toBe(`${first.name} renamed`);
  });
});

it("deletes image rows in preview without shifting tags across blank lines", async () => {
  vi.useFakeTimers();
  try {
    const platform = createBrowserPreviewPlatform();
    const effect = {
      ...sampleConfig.effect_list[0],
      name: "Aligned",
      image_list: ["a.png", "b.png", "c.png"],
      image_tags: "Image 1: first\n\nImage 3: third\n",
      image_audio_list: ["a.wav", "", "c.wav"],
    };
    await resolvePreview(platform.effects.save(effect));
    const result = await resolvePreview(platform.effects.deleteImage("Aligned", 0));
    expect(result.image_list).toEqual(["b.png", "c.png"]);
    expect(result.image_tags).toBe("图片 1：\n图片 2：third\n");
    expect(result.image_audio_list).toEqual(["", "c.wav"]);
  } finally {
    vi.useRealTimers();
  }
});

it("preserves updated relations when saving an outdated character draft", async () => {
  const platform = createBrowserPreviewPlatform();
  const original = (await platform.characters.list())[0];
  const stale = structuredClone(original);
  const graph = await platform.characterRelation.applyRelationChanges(original.name, [
    { op: "add_node", node: { key: "Local" } },
    { op: "upsert_edge", edge: { source: original.name, target: "Local", temperature: 6, content: "Friend" } },
    { op: "upsert_edge", edge: { source: "Local", target: original.name, temperature: 2, content: "Friend" } },
  ]);
  const character = (await platform.characters.list()).find((item) => item.name === original.name)!;
  expect(character.relation_graph).toEqual({ nodes: graph.nodes, edges: graph.edges });
  expect(character.relation_graph).not.toHaveProperty("owner");
  const saved = await platform.characters.save({ ...stale, name: `${original.name} renamed` }, original.name);
  const renamed = await platform.characterRelation.getRelationGraph(saved.name);
  expect(renamed.owner).toBe(saved.name);
  expect(renamed.nodes).toEqual([{ key: saved.name }, { key: "Local" }]);
  expect(renamed.edges).toEqual([
    { source: saved.name, target: "Local", temperature: 6, content: "Friend" },
    { source: "Local", target: saved.name, temperature: 2, content: "Friend" },
  ]);
  expect(saved.relation_graph).toEqual({ nodes: renamed.nodes, edges: renamed.edges });
});

it("renames references in other characters' graphs", async () => {
  const platform = createBrowserPreviewPlatform();
  const [original] = await platform.characters.list();
  const other = await platform.characters.save({ ...original, name: "Other person", sprite_prefix: "other_person" });
  await platform.characterRelation.applyRelationChanges(other.name, [
    { op: "add_node", node: { key: original.name } },
    { op: "upsert_edge", edge: { source: other.name, target: original.name, temperature: 1, content: "Friend" } },
  ]);
  const newName = `${original.name} renamed`;
  await platform.characters.save({ ...original, name: newName }, original.name);
  const graph = await platform.characterRelation.getRelationGraph(other.name);
  expect(graph.edges).toEqual([expect.objectContaining({ source: other.name, target: newName })]);
});

it("rejects a rename that collides with a relation node without changing the character", async () => {
  const platform = createBrowserPreviewPlatform();
  const original = (await platform.characters.list())[0];
  const graph = await platform.characterRelation.applyRelationChanges(original.name, [
    { op: "add_node", node: { key: "Local" } },
  ]);
  await expect(platform.characters.save({ ...original, name: "local" }, original.name)).rejects.toThrow(
    "Node keys must be unique",
  );
  expect(await platform.characterRelation.getRelationGraph(original.name)).toEqual(graph);
  expect((await platform.characters.list()).some((item) => item.name === "local")).toBe(false);
});

it("synthesizes AI chat theme schemes in browser preview mode", async () => {
  const platform = createBrowserPreviewPlatform();
  const generated = await platform.chat.generateTheme({
    mode: "fresh",
    prompt: "星奈 星海观测台 粉紫星空",
  });
  expect(generated.manifest.tokens.global?.themeColor).toBe("#f472b6");
  expect("logs" in generated.manifest.tokens).toBe(false);
});

it("manages multi-tone voice references in browser preview mode", async () => {
  const platform = createBrowserPreviewPlatform();
  const [firstChar] = await platform.characters.list();
  const uploaded = await platform.characters.uploadVoiceReferences({
    name: firstChar.name,
    paths: ["D:/clips/cheerful.wav"],
  });
  const refId = uploaded.voice_references![0].id;
  const annotated = await platform.characters.annotateVoiceReferences({ name: firstChar.name });
  expect(annotated.annotatedCount).toBe(1);
  const updated = await platform.characters.updateVoiceReferences({
    name: firstChar.name,
    items: [{ id: refId, emotion: "cheerful", trigger_tag: "happy", lang: "en", text: "Hello!" }],
  });
  expect(updated.voice_references![0].trigger_tag).toBe("happy");
  const picked = await platform.characters.smartPickVoiceReferences({
    name: firstChar.name,
    folderPath: "D:/bank",
    maxCount: 2,
  });
  expect(picked.pickedCount).toBe(2);
  const deleted = await platform.characters.deleteVoiceReferences({ name: firstChar.name, ids: [refId] });
  expect(deleted.voice_references!.some((item) => item.id === refId)).toBe(false);
});
