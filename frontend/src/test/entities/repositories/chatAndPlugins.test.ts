import { afterEach, describe, expect, it, vi } from "vitest";

import {
  sampleChatSnapshot,
  sampleChatTheme,
  sampleConfig,
  sampleLastLaunch,
  sampleMcpConfig,
} from "../../../shared/platform/sampleData";
import { loadRepositories } from "./loadRepositories";

describe("entity repositories", () => {
  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
    vi.restoreAllMocks();
  });

  it("delegates plugin, MCP, tool, music cover, and chat operations", async () => {
    const effect = sampleConfig.effect_list[0];
    const taskOptions = { onTaskUpdate: vi.fn() };
    const unsubscribe = vi.fn();
    const platform = {
      chat: {
        listConversations: vi.fn().mockResolvedValue([]),
        getCurrentConversation: vi.fn().mockResolvedValue(null),
        reconfigureConversation: vi.fn(),
        prepareConversation: vi.fn(),
        renameConversation: vi.fn(),
        updateConversationSettings: vi.fn(),
        deleteConversation: vi.fn(),
        close: vi.fn().mockResolvedValue(sampleChatSnapshot),
        command: vi.fn().mockResolvedValue(sampleChatSnapshot),
        getHistory: vi.fn().mockResolvedValue(sampleChatSnapshot.historyEntries ?? []),
        getHistoryVoice: vi.fn().mockResolvedValue([]),
        prepareReplay: vi.fn(),
        startReplay: vi.fn(),
        generateReplayVoice: vi.fn(),
        cancelReplay: vi.fn(),
        controlReplay: vi.fn(),
        exportPlayableVn: vi.fn(),
        getReplay: vi.fn(),
        getRuntimeStatus: vi.fn().mockResolvedValue({
          chatProcessRunning: false,
          chatRuntimeClosing: false,
          state: "idle",
        }),
        getSnapshot: vi.fn().mockResolvedValue(sampleChatSnapshot),
        getTheme: vi.fn().mockResolvedValue(sampleChatTheme),
        launch: vi.fn().mockResolvedValue(sampleChatSnapshot),
        resumeLast: vi.fn().mockResolvedValue(sampleChatSnapshot),
        subscribe: vi.fn().mockReturnValue(unsubscribe),
        listThemes: vi.fn().mockResolvedValue([]),
        getThemeManifest: vi.fn().mockResolvedValue({ schema: 1, id: "windborne-adventure", name: {}, tokens: {} }),
        getActiveThemeId: vi.fn().mockResolvedValue("windborne-adventure"),
        setActiveThemeId: vi.fn().mockResolvedValue(undefined),
        uploadTheme: vi.fn().mockResolvedValue({ id: "uploaded", name: {}, source: "user" }),
        uploadAttachments: vi.fn().mockResolvedValue({ attachments: [] }),
        saveTheme: vi.fn().mockResolvedValue({ id: "custom", name: {}, source: "user" }),
        deleteTheme: vi.fn().mockResolvedValue(undefined),
        listThemeAssets: vi.fn().mockResolvedValue([]),
        uploadThemeAsset: vi
          .fn()
          .mockResolvedValue({ path: "assets/bg.png", url: "/api/media", kind: "image", size: 4 }),
        deleteThemeAsset: vi.fn().mockResolvedValue(undefined),
        exportTheme: vi
          .fn()
          .mockResolvedValue({ path: "data/export/chat_themes/custom.zip", downloadUrl: "/api/download" }),
        generateTheme: vi.fn().mockResolvedValue({
          manifest: { schema: 1, id: "ai-star", name: {}, tokens: {} },
          summary: "Starlight",
        }),
        subscribeEvents: vi.fn().mockReturnValue(unsubscribe),
      },
      effects: {
        delete: vi.fn().mockResolvedValue(undefined),
        resetSelfPersona: vi.fn(),
        deleteAllAudio: vi.fn().mockResolvedValue(effect),
        deleteAudio: vi.fn().mockResolvedValue(effect),
        deleteImage: vi.fn().mockResolvedValue(effect),
        export: vi.fn().mockResolvedValue("/tmp/effect.zip"),
        import: vi.fn().mockResolvedValue([effect]),
        list: vi.fn().mockResolvedValue([effect]),
        save: vi.fn().mockResolvedValue(effect),
        saveAudioTags: vi.fn().mockResolvedValue(effect),
        saveImageTags: vi.fn().mockResolvedValue(effect),
        uploadAudio: vi.fn().mockResolvedValue(effect),
        uploadImages: vi.fn().mockResolvedValue(effect),
        uploadImageAudio: vi.fn().mockResolvedValue(effect),
        uploadAmbient: vi.fn().mockResolvedValue(effect),
        deleteAmbient: vi.fn().mockResolvedValue(effect),
        saveAmbientTags: vi.fn().mockResolvedValue(effect),
        saveAmbientLayers: vi.fn().mockResolvedValue(effect),
        uploadAmbientAudio: vi.fn().mockResolvedValue(effect),
      },
      logs: {
        exportDiagnostics: vi.fn().mockResolvedValue("/tmp/diagnostics.zip"),
        getDefault: vi.fn().mockResolvedValue("default log"),
        import: vi.fn().mockResolvedValue(["/tmp/imported.log"]),
        list: vi.fn().mockResolvedValue(["/tmp/shinsekai.log"]),
      },
      mcp: {
        getConfig: vi.fn().mockResolvedValue(sampleMcpConfig),
        openConfigFile: vi.fn().mockResolvedValue("data/config/mcp.yaml"),
        previewTools: vi.fn().mockResolvedValue([]),
        saveAndApply: vi.fn().mockResolvedValue(sampleMcpConfig),
      },
      musicCover: {
        run: vi.fn().mockResolvedValue({ audioPath: "/tmp/out.wav", message: "ok" }),
        saveConfig: vi.fn().mockResolvedValue({ message: "ok", systemConfig: sampleConfig.system_config }),
        search: vi.fn().mockResolvedValue({ items: [], source: "netease" }),
      },
      plugins: {
        appUpdateInfo: vi.fn().mockResolvedValue({ repo: "myouo/Shinsekai", version: "0.1.0" }),
        appUpdateRun: vi.fn().mockResolvedValue({ message: "ok", version: "0.1.0" }),
        appUpdateTags: vi.fn().mockResolvedValue(["v0.1.0"]),
        catalog: vi.fn().mockResolvedValue([]),
        getUi: vi.fn().mockResolvedValue({ pages: [], pluginId: "core-tools" }),
        install: vi.fn().mockResolvedValue({ id: "core-tools" }),
        list: vi.fn().mockResolvedValue([]),
        listPageSections: vi.fn().mockResolvedValue([]),
        listSessionBehaviors: vi.fn().mockResolvedValue([]),
        listSidebarPages: vi.fn().mockResolvedValue([]),
        listSlotContributions: vi.fn().mockResolvedValue([]),
        status: vi.fn().mockResolvedValue({ status: "ready" }),
        repoTags: vi.fn().mockResolvedValue(["v0.1.0"]),
        scanLocal: vi.fn().mockResolvedValue({
          author: "Shinsekai Contributors",
          desc: "Example plugin",
          display_name: "Shinsekai Plugin",
          entry: "plugins.plugin_example.plugin:ExamplePlugin",
          path: "/tmp/plugin-example",
          repo: "https://github.com/shinsekai/plugin-example",
          lowest_shinsekai_version: ">=0.2.0",
          social_link: "https://github.com/shinsekai",
          tags: ["shinsekai"],
          warnings: [],
        }),
        validateSubmission: vi.fn().mockResolvedValue({ errors: [], json: "{}", ok: true }),
        buildSubmissionIssueUrl: vi.fn().mockResolvedValue({
          issueUrl: "https://github.com/RachelForster/Shinsekai-Plugin-Registry/issues/new",
          json: "{}",
          submission: {
            author: "Shinsekai Contributors",
            desc: "Example plugin",
            display_name: "Shinsekai Plugin",
            repo: "https://github.com/shinsekai/plugin-example",
            lowest_shinsekai_version: ">=0.2.0",
            social_link: "",
            tags: ["shinsekai"],
          },
          submitUrl: "https://github.com/RachelForster/Shinsekai-Plugin-Registry/issues/new",
        }),
        copySubmissionJson: vi.fn().mockResolvedValue({
          clipboardText: "{}",
          json: "{}",
          message: "copied",
          submission: {
            author: "Shinsekai Contributors",
            desc: "Example plugin",
            display_name: "Shinsekai Plugin",
            repo: "https://github.com/shinsekai/plugin-example",
            lowest_shinsekai_version: ">=0.2.0",
            social_link: "",
            tags: ["shinsekai"],
          },
        }),
        runPageSectionAction: vi.fn().mockResolvedValue({
          kind: "success",
          message: "ok",
          result: {},
          section: {
            id: "sec",
            navLabel: "Sec",
            order: 1,
            page: "system",
            pluginId: "core-tools",
            pluginVersion: "1.0",
            renderer: "schema",
            slot: "main",
            title: "Sec",
            description: "",
          },
        }),
        runUiAction: vi.fn().mockResolvedValue({
          message: "ok",
          page: {
            id: "settings",
            kind: "settings",
            order: 0,
            pluginId: "core-tools",
            pluginVersion: "1.0",
            title: "Settings",
          },
          plugin: { id: "core-tools" },
          result: { reloaded: true },
        }),
        runSlotContribution: vi.fn().mockResolvedValue({
          id: "demo",
          kind: "success",
          message: "ok",
          pluginId: "core-tools",
        }),
        savePageSectionValues: vi.fn().mockResolvedValue({
          kind: "success",
          message: "saved",
          section: {
            id: "sec",
            navLabel: "Sec",
            order: 1,
            page: "system",
            pluginId: "core-tools",
            pluginVersion: "1.0",
            renderer: "schema",
            slot: "main",
            title: "Sec",
            description: "",
          },
        }),
        saveUiConfig: vi.fn().mockResolvedValue({ message: "ok", values: {} }),
        setEnabled: vi.fn().mockResolvedValue({ id: "core-tools" }),
        uninstall: vi.fn().mockResolvedValue({ message: "ok" }),
      },
      runtime: {
        installMissingDependency: vi.fn().mockResolvedValue({ message: "installed" }),
      },
      tools: {
        cropSprites: vi.fn().mockResolvedValue({ count: 1, message: "ok" }),
        generateSpritePrompts: vi.fn().mockResolvedValue({ prompts: ["smile"] }),
        generateSprites: vi.fn().mockResolvedValue({ count: 1, message: "ok" }),
        removeSpriteBackground: vi.fn().mockResolvedValue({ count: 1, message: "ok" }),
      },
    };
    const { chat, effect: effects, logs, musicCover, plugin, tools } = await loadRepositories(platform);
    const listener = vi.fn();
    const themeArchive = new File(["theme"], "theme.zip", { type: "application/zip" });

    await chat.getChatSnapshot();
    expect(platform.chat.getSnapshot).toHaveBeenLastCalledWith();
    await chat.getChatObserverSnapshot();
    expect(platform.chat.getSnapshot).toHaveBeenLastCalledWith({ claimRenderer: false });
    await chat.getChatRuntimeStatus();
    await chat.closeChat();
    await chat.closeChat({ expectedSessionId: "A" });
    expect(platform.chat.close).toHaveBeenLastCalledWith({ expectedSessionId: "A" });
    await chat.getChatTheme();
    await chat.launchChat(sampleLastLaunch, taskOptions);
    await chat.installMissingRuntimeDependency({ moduleName: "mem0" }, taskOptions);
    await chat.resumeLastChat(taskOptions);
    await chat.resumeLastChat(taskOptions, { enableMobileAccess: true });
    await chat.resumeLastChat(taskOptions, { enableMobileAccess: false });
    await chat.sendChatCommand({ payload: "hi", type: "send-message" });
    await chat.getChatHistory();
    expect(chat.subscribeChat(listener)).toBe(unsubscribe);
    await chat.listChatThemes();
    await chat.getChatThemeManifest("windborne-adventure");
    await chat.getActiveChatThemeId();
    await chat.setActiveChatTheme("uploaded");
    await chat.uploadChatTheme(themeArchive);
    await chat.saveChatTheme({
      baseId: "windborne-adventure",
      manifest: { id: "custom", name: { en: "Custom" }, schema: 1, tokens: {} },
    });
    await chat.deleteChatTheme("uploaded");
    await chat.listChatThemeAssets("custom");
    await chat.uploadChatThemeAsset("custom", new File(["x"], "bg.png", { type: "image/png" }), "assets/bg.png");
    await chat.deleteChatThemeAsset("custom", "assets/bg.png");
    await chat.exportChatTheme("custom");
    await chat.generateChatTheme({ mode: "fresh", prompt: "Hoshina starlight" });
    expect(chat.subscribeChatEvents(listener)).toBe(unsubscribe);
    expect(platform.chat.getRuntimeStatus).toHaveBeenCalledTimes(1);
    await effects.listEffects();
    await effects.saveEffect(effect, "Old Effect");
    await effects.saveEffectAudioTags({ audioTags: "spark", name: "Spark" });
    await effects.deleteEffect("Spark");
    await effects.deleteEffectAudio("Spark", 0);
    await effects.deleteAllEffectAudio("Spark");
    await effects.importEffects(["/tmp/effect.zip"]);
    await effects.exportEffect("Spark");
    await effects.uploadEffectAudio({ audioTags: "spark", name: "Spark", paths: ["/tmp/spark.wav"] });
    await logs.getDefaultLog();
    await logs.listLogFiles();
    await logs.exportDiagnosticBundle();
    await logs.importLog(["/tmp/shinsekai.log"]);
    await logs.readLog("/tmp/shinsekai.log");
    await plugin.getPluginUiDetail("core-tools");
    await plugin.savePluginUiConfig("core-tools", "settings", { enabled: true });
    await plugin.runPluginUiAction("core-tools", "settings", "reload", { enabled: true });
    await plugin.listPluginCatalog();
    await plugin.getPluginLoadStatus();
    await plugin.listRepoTags("myouo/Shinsekai");
    await plugin.scanLocalPlugin("/tmp/plugin-example");
    await plugin.validatePluginSubmission({
      author: "Shinsekai Contributors",
      desc: "Example plugin",
      display_name: "Shinsekai Plugin",
      repo: "https://github.com/shinsekai/plugin-example",
      lowest_shinsekai_version: ">=0.2.0",
      social_link: "",
      tags: ["shinsekai"],
    });
    await plugin.buildPluginSubmissionIssueUrl({
      author: "Shinsekai Contributors",
      desc: "Example plugin",
      display_name: "Shinsekai Plugin",
      repo: "https://github.com/shinsekai/plugin-example",
      lowest_shinsekai_version: ">=0.2.0",
      social_link: "",
      tags: ["shinsekai"],
    });
    await plugin.copyPluginSubmissionJson({
      author: "Shinsekai Contributors",
      desc: "Example plugin",
      display_name: "Shinsekai Plugin",
      repo: "https://github.com/shinsekai/plugin-example",
      lowest_shinsekai_version: ">=0.2.0",
      social_link: "",
      tags: ["shinsekai"],
    });
    await plugin.getAppUpdateInfo();
    await plugin.listAppUpdateTags();
    await plugin.runAppUpdate({ refKind: "tag", tagName: "v0.1.0" }, taskOptions);
    await plugin.installPlugin({ source: "repo", tagName: "v0.1.0" }, taskOptions);
    await plugin.listPluginSlotContributions();
    await plugin.listPluginSessionBehaviors();
    await plugin.runPluginSlotContribution("core-tools", "demo");
    await plugin.listPluginSidebarPages();
    await plugin.listPluginPageSections({ entityId: "Alice", entityType: "character", page: "characters" });
    await plugin.savePluginSectionValues("core-tools", "sec", { flag: true }, { page: "system" });
    await plugin.runPluginSectionAction("core-tools", "sec", "sync", { flag: true }, { page: "system" });
    await plugin.setPluginEnabled("core-tools", false);
    await plugin.uninstallPlugin("core-tools");
    await plugin.getMcpConfig();
    await plugin.openMcpConfigFile();
    await plugin.previewMcpTools(sampleMcpConfig, taskOptions);
    await plugin.saveAndApplyMcpConfig(sampleMcpConfig, taskOptions);
    await tools.generateSpritePrompts({ characterName: "Nanami", count: 2 }, taskOptions);
    await tools.generateSprites(
      { characterName: "Nanami", prompts: ["smile"], referenceImage: "/tmp/ref.png" },
      taskOptions,
    );
    await tools.cropSprites({ inputDir: "/tmp/in", ratio: 1.5 }, taskOptions);
    await tools.removeSpriteBackground({ inputDir: "/tmp/in" }, taskOptions);
    await musicCover.saveMusicCoverConfig(sampleConfig.system_config);
    await musicCover.searchMusicCover({ query: "song", source: "youtube" });
    await musicCover.runMusicCover({ pickIndex: 0, query: "song", skipRvc: false, source: "youtube" }, taskOptions);

    expect(platform.chat.close).toHaveBeenCalledTimes(2);
    expect(platform.chat.launch).toHaveBeenCalledWith(sampleLastLaunch, taskOptions);
    expect(platform.chat.resumeLast).toHaveBeenNthCalledWith(1, taskOptions, undefined);
    expect(platform.chat.resumeLast).toHaveBeenNthCalledWith(2, taskOptions, { enableMobileAccess: true });
    expect(platform.chat.resumeLast).toHaveBeenNthCalledWith(3, taskOptions, { enableMobileAccess: false });
    expect(platform.runtime.installMissingDependency).toHaveBeenCalledWith({ moduleName: "mem0" }, taskOptions);
    expect(platform.chat.uploadTheme).toHaveBeenCalledWith(themeArchive);
    expect(platform.chat.generateTheme).toHaveBeenCalledWith({ mode: "fresh", prompt: "Hoshina starlight" });
    expect(platform.effects.uploadAudio).toHaveBeenCalledWith({
      audioTags: "spark",
      name: "Spark",
      paths: ["/tmp/spark.wav"],
    });
    expect(platform.logs.import).toHaveBeenCalledWith(["/tmp/shinsekai.log"]);
    expect(platform.logs.import).toHaveBeenCalledTimes(2);
    expect(platform.plugins.status).toHaveBeenCalledTimes(1);
    expect(platform.plugins.listSessionBehaviors).toHaveBeenCalledTimes(1);
    expect(platform.plugins.appUpdateRun).toHaveBeenCalledWith({ refKind: "tag", tagName: "v0.1.0" }, taskOptions);
    expect(platform.plugins.install).toHaveBeenCalledWith({ source: "repo", tagName: "v0.1.0" }, taskOptions);
    expect(platform.mcp.previewTools).toHaveBeenCalledWith(sampleMcpConfig, taskOptions);
    expect(platform.tools.generateSprites).toHaveBeenCalledWith(
      { characterName: "Nanami", prompts: ["smile"], referenceImage: "/tmp/ref.png" },
      taskOptions,
    );
    expect(platform.musicCover.run).toHaveBeenCalledWith(
      { pickIndex: 0, query: "song", skipRvc: false, source: "youtube" },
      taskOptions,
    );
  });
});
