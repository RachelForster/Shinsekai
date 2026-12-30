import { afterEach, describe, expect, it, vi } from "vitest";

import {
  sampleChatSnapshot,
  sampleChatTheme,
  sampleConfig,
  sampleLastLaunch,
  sampleMcpConfig,
  sampleTemplates,
} from "../../../shared/platform/sampleData";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";

async function loadRepositories(platform: Partial<ShinsekaiPlatform>) {
  vi.resetModules();
  window.__SHINSEKAI_IPC__ = platform as ShinsekaiPlatform;
  return {
    background: await import("../../../entities/background/repository"),
    character: await import("../../../entities/character/repository"),
    chat: await import("../../../entities/chat/repository"),
    config: await import("../../../entities/config/repository"),
    effect: await import("../../../entities/effect/repository"),
    files: await import("../../../entities/files/repository"),
    logs: await import("../../../entities/logs/repository"),
    modelAssets: await import("../../../entities/model-assets/repository"),
    musicCover: await import("../../../entities/music-cover/repository"),
    plugin: await import("../../../entities/plugin/repository"),
    template: await import("../../../entities/template/repository"),
    tools: await import("../../../entities/tools/repository"),
  };
}

describe("entity repositories", () => {
  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
    vi.restoreAllMocks();
  });

  it("delegates config, files, and template operations to the active platform", async () => {
    const apiConfig = sampleConfig.api_config;
    const systemConfig = sampleConfig.system_config;
    const template = sampleTemplates[0];
    const taskOptions = { onTaskUpdate: vi.fn() };
    const platform = {
      config: {
        cancelTtsBundleDownload: vi.fn().mockResolvedValue({ id: "task-1", status: "cancelled" }),
        detectNetworkProxy: vi.fn().mockResolvedValue({
          http_proxy_url: "http://127.0.0.1:7890",
          https_proxy_url: "http://127.0.0.1:7890",
          socks5_proxy_url: "",
          source: "environment",
        }),
        downloadTtsBundle: vi.fn().mockResolvedValue({ path: "/runtime", provider: "genie-tts" }),
        fetchLlmModels: vi.fn().mockResolvedValue([{ id: "deepseek-chat", tags: ["chat"] }]),
        fetchTtsModels: vi.fn().mockResolvedValue([{ id: "seed-icl-2.0", tags: [] }]),
        testLlmConnection: vi.fn().mockResolvedValue({ message: "ok" }),
        testComfyuiConnection: vi.fn().mockResolvedValue({ ok: true, code: "connected" as const }),
        get: vi.fn().mockResolvedValue(sampleConfig),
        getMemoryStatus: vi.fn().mockResolvedValue({ status: "ready" }),
        getTtsBundleRecommendation: vi.fn().mockResolvedValue({ gpus: [], kind: "genie", platform: "linux" }),
        saveApi: vi.fn().mockResolvedValue(apiConfig),
        saveSystem: vi.fn().mockResolvedValue(systemConfig),
      },
      files: {
        openT2iWorkflowFolder: vi.fn().mockResolvedValue({ path: "/app/ai/t2i/workflows" }),
        modelUrl: vi.fn(() => "/api/avatar/file"),
        browse: vi.fn().mockResolvedValue({ cwd: "/tmp", entries: [], roots: [] }),
        fileUrl: vi.fn((path: string) => `file://${path}`),
        thumbnailBatch: vi.fn((paths: string[], options?: { size?: number }) =>
          Promise.resolve(Object.fromEntries(paths.map((path) => [path, `batch://${options?.size ?? 0}/${path}`]))),
        ),
        thumbnailUrl: vi.fn((path: string, options?: { size?: number }) => `thumb://${options?.size ?? 0}/${path}`),
        openExternal: vi.fn().mockResolvedValue(undefined),
      },
      templates: {
        generate: vi.fn().mockResolvedValue(template),
        getPresets: vi.fn().mockResolvedValue({ groups: [], presets: [] }),
        getSession: vi.fn().mockResolvedValue(null),
        list: vi.fn().mockResolvedValue(sampleTemplates),
        listDialogFormats: vi.fn().mockResolvedValue([
          { id: "xml_v1", label: "XML / HTML Tags", builtin: true },
          { id: "json_v1", label: "JSON", builtin: true },
        ]),
        save: vi.fn().mockResolvedValue(template),
        savePresets: vi.fn().mockResolvedValue({ groups: [], presets: [] }),
        saveLaunch: vi.fn().mockResolvedValue({ characterNames: ["Nanami"], templateId: "default" }),
        saveSession: vi.fn().mockResolvedValue({ characterNames: ["Nanami"], templateId: "default" }),
        saveSetupDraft: vi.fn().mockResolvedValue({ characterNames: ["Nanami"], templateId: "default" }),
      },
    };
    const { config, files, template: templates } = await loadRepositories(platform);

    await expect(config.getAppConfig()).resolves.toBe(sampleConfig);
    await config.fetchLlmModels({ apiKey: "key", baseUrl: "https://api.example.test", provider: "Deepseek" });
    await expect(
      config.fetchTtsModels({ config: { api_key: "key", voice: "S_1" }, provider: "doubao-tts" }),
    ).resolves.toEqual([{ id: "seed-icl-2.0", tags: [] }]);
    await config.testComfyuiConnection({ baseUrl: "http://localhost:8189" });
    await config.testLlmConnection({
      apiKey: "key",
      baseUrl: "https://api.example.test",
      model: "deepseek-chat",
      provider: "Deepseek",
    });
    await config.downloadTtsBundle({ kind: "genie" }, taskOptions);
    await config.cancelTtsBundleDownload("task-1");
    await config.detectNetworkProxy();
    await config.getMemoryStatus();
    await config.getTtsBundleRecommendation();
    await config.saveApiConfig(apiConfig);
    await config.saveSystemConfig(systemConfig);
    await files.browseFiles({ path: "/tmp", showHidden: true });
    await expect(files.openT2iWorkflowFolder()).resolves.toEqual({ path: "/app/ai/t2i/workflows" });
    expect(platform.files.openT2iWorkflowFolder).toHaveBeenCalledTimes(1);
    expect(files.fileUrl("/tmp/a.png")).toBe("file:///tmp/a.png");
    expect(files.modelFileUrl("C:\\models\\alice.model3.json")).toBe("/api/avatar/file");
    expect(platform.files.modelUrl).toHaveBeenCalledWith("C:\\models\\alice.model3.json", "alice.model3.json");
    files.modelFileUrl("/tmp/alice.model3.json", "states/smile.json");
    expect(platform.files.modelUrl).toHaveBeenCalledWith("/tmp/alice.model3.json", "states/smile.json");
    expect(files.fileThumbnailUrl("/tmp/a.png", 160)).toBe("thumb://160//tmp/a.png");
    await expect(files.fileThumbnailBatch(["/tmp/a.png", "/tmp/a.png"], 160)).resolves.toEqual({
      "/tmp/a.png": "batch://160//tmp/a.png",
    });
    await files.openExternal("https://example.test");
    await templates.listTemplates();
    await templates.getUserPromptPresets();
    await templates.saveUserPromptPresets({ groups: ["Style"], presets: [] });
    await templates.saveTemplate(template);
    await templates.generateTemplate({
      backgroundName: "默认房间",
      characters: ["Nanami"],
      name: "新模板",
      scenario: "scene",
    });
    await templates.getTemplateSession();
    await templates.saveTemplateSession({
      background: "默认房间",
      effectNames: [],
      filenameStub: "default",
      historyPath: "",
      initSpritePath: "",
      maxDialogItems: 0,
      maxSpeechChars: 0,
      roomId: "",
      scenario: "scene",
      selectedCharacters: ["Nanami"],
      system: "sys",
      templateFileDropdown: "default",
      useCg: false,
      useChoice: true,
      useCot: false,
      useEffect: true,
      useNarration: true,
      useStat: true,
      useTranslation: true,
      voiceLanguage: "ja",
    });

    expect(platform.config.fetchLlmModels).toHaveBeenCalledWith({
      apiKey: "key",
      baseUrl: "https://api.example.test",
      provider: "Deepseek",
    });
    expect(platform.config.fetchTtsModels).toHaveBeenCalledWith({
      config: { api_key: "key", voice: "S_1" },
      provider: "doubao-tts",
    });
    expect(platform.config.testLlmConnection).toHaveBeenCalledWith({
      apiKey: "key",
      baseUrl: "https://api.example.test",
      model: "deepseek-chat",
      provider: "Deepseek",
    });
    expect(platform.config.downloadTtsBundle).toHaveBeenCalledWith({ kind: "genie" }, taskOptions);
    expect(platform.config.testComfyuiConnection).toHaveBeenCalledWith({ baseUrl: "http://localhost:8189" });
    expect(platform.config.cancelTtsBundleDownload).toHaveBeenCalledWith("task-1");
    expect(platform.config.detectNetworkProxy).toHaveBeenCalledWith();
    expect(platform.files.browse).toHaveBeenCalledWith({ path: "/tmp", showHidden: true });
    expect(platform.files.thumbnailBatch).toHaveBeenCalledWith(["/tmp/a.png"], { delivery: "url", size: 160 });
    expect(platform.files.openExternal).toHaveBeenCalledWith("https://example.test");
    expect(platform.templates.generate).toHaveBeenCalledWith({
      backgroundName: "默认房间",
      characters: ["Nanami"],
      name: "新模板",
      scenario: "scene",
    });
  });

  it("delegates generic model asset checks and downloads", async () => {
    const ref = { assetId: "asr.faster-whisper", variant: "small" };
    const status = {
      ...ref,
      cached: false,
      downloadable: true,
      repoId: "Systran/faster-whisper-small",
      source: "huggingface" as const,
      title: "Whisper ASR",
    };
    const result = { ...status, cached: true, downloaded: true, path: "/cache/small" };
    const options = { onTaskUpdate: vi.fn() };
    const platform = {
      modelAssets: {
        download: vi.fn().mockResolvedValue(result),
        status: vi.fn().mockResolvedValue(status),
      },
    };
    const { modelAssets } = await loadRepositories(platform);

    await expect(modelAssets.getModelAssetStatus(ref)).resolves.toEqual(status);
    await expect(modelAssets.downloadModelAsset(ref, options)).resolves.toEqual(result);
    expect(platform.modelAssets.status).toHaveBeenCalledWith(ref);
    expect(platform.modelAssets.download).toHaveBeenCalledWith(ref, options);
  });

  it("chunks and caches thumbnail batch requests", async () => {
    const paths = Array.from({ length: 130 }, (_, index) => `/tmp/background-${index}.png`);
    const platform = {
      files: {
        openT2iWorkflowFolder: vi.fn().mockResolvedValue({ path: "/app/ai/t2i/workflows" }),
        modelUrl: vi.fn(() => "/api/avatar/file"),
        browse: vi.fn().mockResolvedValue({ cwd: "/tmp", entries: [], roots: [] }),
        fileUrl: vi.fn((path: string) => `file://${path}`),
        thumbnailBatch: vi.fn((batch: string[], options?: { size?: number }) =>
          Promise.resolve(Object.fromEntries(batch.map((path) => [path, `batch://${options?.size ?? 0}/${path}`]))),
        ),
        thumbnailUrl: vi.fn((path: string, options?: { size?: number }) => `thumb://${options?.size ?? 0}/${path}`),
        openExternal: vi.fn().mockResolvedValue(undefined),
      },
    };
    const { files } = await loadRepositories(platform);

    const firstResult = await files.fileThumbnailBatch(paths, 160);
    const secondResult = await files.fileThumbnailBatch(paths, 160);

    expect(Object.keys(firstResult)).toHaveLength(130);
    expect(secondResult).toEqual(firstResult);
    expect(platform.files.thumbnailBatch).toHaveBeenCalledTimes(2);
    expect(platform.files.thumbnailBatch.mock.calls.map(([batch]) => batch.length)).toEqual([128, 2]);
  });

  it("reports thumbnail batch chunks as they resolve", async () => {
    const paths = ["/tmp/background-a.png", "/tmp/background-b.png"];
    const platform = {
      files: {
        openT2iWorkflowFolder: vi.fn().mockResolvedValue({ path: "/app/ai/t2i/workflows" }),
        modelUrl: vi.fn(() => "/api/avatar/file"),
        browse: vi.fn().mockResolvedValue({ cwd: "/tmp", entries: [], roots: [] }),
        fileUrl: vi.fn((path: string) => `file://${path}`),
        thumbnailBatch: vi.fn((batch: string[], options?: { delivery?: "data" | "url"; size?: number }) =>
          Promise.resolve(
            Object.fromEntries(
              batch.map((path) => [path, `${options?.delivery ?? "url"}://${options?.size ?? 0}/${path}`]),
            ),
          ),
        ),
        thumbnailUrl: vi.fn((path: string, options?: { size?: number }) => `thumb://${options?.size ?? 0}/${path}`),
        openExternal: vi.fn().mockResolvedValue(undefined),
      },
    };
    const { files } = await loadRepositories(platform);
    const onBatch = vi.fn();

    const result = await files.fileThumbnailBatch(paths, 160, { batchSize: 1, delivery: "data", onBatch });

    expect(result).toEqual({
      "/tmp/background-a.png": "data://160//tmp/background-a.png",
      "/tmp/background-b.png": "data://160//tmp/background-b.png",
    });
    expect(onBatch).toHaveBeenCalledTimes(2);
    expect(onBatch).toHaveBeenNthCalledWith(1, { "/tmp/background-a.png": "data://160//tmp/background-a.png" });
    expect(onBatch).toHaveBeenNthCalledWith(2, { "/tmp/background-b.png": "data://160//tmp/background-b.png" });
    expect(platform.files.thumbnailBatch).toHaveBeenCalledWith(["/tmp/background-a.png"], {
      delivery: "data",
      size: 160,
    });
  });

  it("falls back per thumbnail batch chunk when the platform batch fails", async () => {
    const paths = Array.from({ length: 130 }, (_, index) => `/tmp/background-${index}.png`);
    const platform = {
      files: {
        openT2iWorkflowFolder: vi.fn().mockResolvedValue({ path: "/app/ai/t2i/workflows" }),
        modelUrl: vi.fn(() => "/api/avatar/file"),
        browse: vi.fn().mockResolvedValue({ cwd: "/tmp", entries: [], roots: [] }),
        fileUrl: vi.fn((path: string) => `file://${path}`),
        thumbnailBatch: vi.fn((batch: string[], options?: { size?: number }) => {
          if (batch.length === 2) {
            return Promise.reject(new Error("batch failed"));
          }
          return Promise.resolve(
            Object.fromEntries(batch.map((path) => [path, `batch://${options?.size ?? 0}/${path}`])),
          );
        }),
        thumbnailUrl: vi.fn((path: string, options?: { size?: number }) => `thumb://${options?.size ?? 0}/${path}`),
        openExternal: vi.fn().mockResolvedValue(undefined),
      },
    };
    const { files } = await loadRepositories(platform);

    const result = await files.fileThumbnailBatch(paths, 160);

    expect(result["/tmp/background-0.png"]).toBe("batch://160//tmp/background-0.png");
    expect(result["/tmp/background-128.png"]).toBe("thumb://160//tmp/background-128.png");
    expect(result["/tmp/background-129.png"]).toBe("thumb://160//tmp/background-129.png");
  });

  it("delegates character and background asset operations", async () => {
    const character = sampleConfig.characters[0];
    const background = sampleConfig.background_list[0];
    const platform = {
      backgrounds: {
        autoLabelImages: vi.fn().mockResolvedValue({}),
        delete: vi.fn().mockResolvedValue(undefined),
        resetSelfPersona: vi.fn(),
        deleteAllBgm: vi.fn().mockResolvedValue(background),
        deleteAllImages: vi.fn().mockResolvedValue(background),
        deleteBgm: vi.fn().mockResolvedValue(background),
        deleteImage: vi.fn().mockResolvedValue(background),
        export: vi.fn().mockResolvedValue("/tmp/room.zip"),
        import: vi.fn().mockResolvedValue([background]),
        list: vi.fn().mockResolvedValue([background]),
        save: vi.fn().mockResolvedValue(background),
        saveBgmTags: vi.fn().mockResolvedValue(background),
        saveImageTags: vi.fn().mockResolvedValue(background),
        translateFields: vi.fn().mockResolvedValue({ bgTags: "tag", bgmTags: "music", name: "Room" }),
        uploadBgm: vi.fn().mockResolvedValue(background),
        uploadImages: vi.fn().mockResolvedValue(background),
      },
      characters: {
        deletionGuard: vi.fn(),
        importModel: vi.fn().mockResolvedValue(character),
        importModelStates: vi.fn().mockResolvedValue(character),
        bootstrapModelStates: vi.fn().mockResolvedValue(character),
        deleteModelStates: vi.fn().mockResolvedValue(character),
        saveModelState: vi.fn().mockResolvedValue(character),
        autoLabelSprites: vi.fn().mockResolvedValue({}),
        planSprites: vi.fn().mockResolvedValue({ items: [] }),
        renderSprite: vi.fn().mockResolvedValue({}),
        animateSprite: vi.fn().mockResolvedValue({}),
        getSpriteMouthSetup: vi.fn(),
        configureSpriteMouth: vi.fn(),
        importSpriteMouthModels: vi.fn(),
        downloadSpriteMouthModels: vi.fn(),
        installSpriteMouthRuntime: vi.fn(),
        generateSpriteMouth: vi.fn(),
        readSpriteMouth: vi.fn(),
        saveSpriteMouths: vi.fn(),
        removeSpriteMouth: vi.fn(),
        captureSpriteFrame: vi.fn().mockResolvedValue({}),
        removeSpriteBackground: vi.fn().mockResolvedValue({}),
        importGeneratedSprites: vi.fn().mockResolvedValue(character),
        delete: vi.fn().mockResolvedValue(undefined),
        resetSelfPersona: vi.fn(),
        deleteAllSprites: vi.fn().mockResolvedValue(character),
        deleteMemory: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, memories: [] }),
        deleteMemories: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, memories: [] }),
        exportMemories: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, text: "" }),
        pinMemory: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, memories: [] }),
        awakenMemory: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, memories: [] }),
        deleteSprite: vi.fn().mockResolvedValue(character),
        deleteSpriteVoice: vi.fn().mockResolvedValue(character),
        ensureBriefs: vi.fn().mockResolvedValue({ characters: [character], generatedNames: [] }),
        export: vi.fn().mockResolvedValue("/tmp/nanami.zip"),
        generateBrief: vi.fn().mockResolvedValue({ characterBrief: "brief", message: "ok" }),
        generateSetting: vi
          .fn()
          .mockResolvedValue({ characterBrief: "brief", characterSetting: "kind", message: "ok" }),
        getMem0Status: vi.fn().mockResolvedValue({ status: "ready" }),
        import: vi.fn().mockResolvedValue([character]),
        importMemories: vi.fn().mockResolvedValue({
          chunkCount: 1,
          duplicateCount: 0,
          estimatedTotalTokens: 100,
          extractedCount: 1,
          fileCount: 1,
          savedCount: 1,
        }),
        list: vi.fn().mockResolvedValue([character]),
        revision: vi.fn().mockResolvedValue("catalog-v1"),
        listMemories: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 0, memories: [] }),
        previewMemoryImport: vi.fn().mockResolvedValue({
          chunkCount: 1,
          dialogueCharacters: 100,
          dialogueLineCount: 2,
          estimatedInputTokens: 80,
          estimatedOutputTokens: 20,
          estimatedTotalTokens: 100,
          fileCount: 1,
          files: [],
          sourceTokens: 25,
          warnings: [],
        }),
        remember: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 1, memories: [] }),
        searchMemories: vi.fn().mockResolvedValue({ agentId: "Nanami", count: 1, memories: [] }),
        analyzeSpriteTransitions: vi.fn(),
        generateSpriteTransition: vi.fn(),
        saveSpriteTransitions: vi.fn(),
        save: vi.fn().mockResolvedValue(character),
        saveEmotionTags: vi.fn().mockResolvedValue(character),
        saveSpriteScale: vi.fn().mockResolvedValue(character),
        saveSpriteGroups: vi.fn().mockResolvedValue(character),
        autoGroupSprites: vi.fn().mockResolvedValue({
          characterName: "Nanami",
          avatarType: "static",
          groups: [],
          spriteGroups: ["默认"],
          assignments: {},
          changedCount: 0,
        }),
        saveSpriteVoiceText: vi.fn().mockResolvedValue(character),
        saveSpriteVoiceType: vi.fn().mockResolvedValue(character),
        translateFields: vi.fn().mockResolvedValue({ characterSetting: "kind", emotionTags: "happy", name: "Nanami" }),
        uploadSpriteVoice: vi.fn().mockResolvedValue(character),
        uploadSprites: vi.fn().mockResolvedValue(character),
        uploadVoiceReferences: vi.fn().mockResolvedValue(character),
        updateVoiceReferences: vi.fn().mockResolvedValue(character),
        deleteVoiceReferences: vi.fn().mockResolvedValue(character),
        annotateVoiceReferences: vi.fn().mockResolvedValue({
          annotatedCount: 1,
          character,
          failedCount: 0,
          failures: [],
          skippedCount: 0,
        }),
        smartPickVoiceReferences: vi.fn().mockResolvedValue({
          character,
          eligibleCount: 1,
          emotionBuckets: ["happy"],
          pickedCount: 1,
          scannedCount: 2,
        }),
        cancelVoiceReferenceTask: vi.fn().mockResolvedValue({ cancelRequested: true, id: "vr-task-1" }),
      },
    };
    const { background: backgrounds, character: characters } = await loadRepositories(platform);

    await backgrounds.saveBackground(background, "Old Room");
    await backgrounds.saveBackgroundImageTags({ bgTags: "day", name: "Room" });
    await backgrounds.saveBackgroundBgmTags({ bgmTags: "music", name: "Room" });
    await backgrounds.deleteBackgroundImage("Room", 1);
    await backgrounds.deleteAllBackgroundImages("Room");
    await backgrounds.deleteBackgroundBgm("Room", 2);
    await backgrounds.deleteAllBackgroundBgm("Room");
    await backgrounds.importBackgrounds(["/tmp/room.zip"]);
    await backgrounds.exportBackground("Room");
    await backgrounds.translateBackgroundFields({ bgTags: "day", bgmTags: "music", name: "Room" });
    await backgrounds.uploadBackgroundImages({ bgTags: "day", name: "Room", paths: ["/tmp/a.png"] });
    await backgrounds.uploadBackgroundBgm({ bgmTags: "music", name: "Room", paths: ["/tmp/a.mp3"] });
    await backgrounds.autoLabelBackgroundImages("Room");
    await characters.saveCharacter(character, "Old Nanami");
    const modelImport = { name: "Nanami", avatar_type: "l2d", source_path: "/tmp/alice.model3.json" };
    await expect(characters.importCharacterModel(modelImport)).resolves.toBe(character);
    await expect(
      characters.bootstrapCharacterModelStates({
        name: "Nanami",
        avatar_type: "l2d",
        model_path: "/tmp/alice.model3.json",
      }),
    ).resolves.toBe(character);
    const modelState = {
      name: "Nanami",
      avatar_type: "l2d",
      model_path: "/tmp/alice.model3.json",
      sprite_index: -1,
      path: "",
      state: { parameters: {}, expressions: [], motion: "" },
      tags: "happy",
    };
    await expect(characters.saveCharacterModelState(modelState)).resolves.toBe(character);
    await characters.generateCharacterSetting({ name: "Nanami", setting: "kind" });
    await characters.translateCharacterFields({ characterSetting: "kind", emotionTags: "happy", name: "Nanami" });
    await characters.listCharacterMemories("Nanami");
    await characters.searchCharacterMemories({ name: "Nanami", query: "tea" });
    await characters.rememberCharacterMemory("Nanami", "likes tea");
    await characters.deleteCharacterMemory("Nanami", "memory-1");
    await characters.deleteCharacterMemories("Nanami", ["memory-1", "memory-2"]);
    await characters.exportCharacterMemories({ name: "Nanami", memoryIds: ["memory-1"] });
    await characters.listCharacterMemories("Nanami", { offset: 200, limit: 200 });
    const historyFile = new File(["User: hello"], "history.json");
    await characters.previewCharacterMemoryImport("Nanami", [historyFile]);
    await characters.importCharacterMemories("Nanami", [historyFile]);
    await characters.uploadCharacterSprites({ emotionTags: "happy", name: "Nanami", paths: ["/tmp/a.png"] });
    await characters.saveCharacterEmotionTags("Nanami", "happy");
    await characters.deleteCharacterSprite("Nanami", 0);
    await characters.deleteAllCharacterSprites("Nanami");
    await characters.saveSpriteScale("Nanami", 1.2);
    await characters.uploadSpriteVoice({ name: "Nanami", spriteIndex: 0, voicePath: "/tmp/a.wav", voiceText: "hello" });
    await characters.saveSpriteVoiceText("Nanami", 0, "hello");
    await characters.deleteSpriteVoice("Nanami", 0);
    await characters.autoLabelCharacterSprites("Nanami");
    await characters.uploadCharacterVoiceReferences({ name: "Nanami", paths: ["/tmp/happy.wav"] });
    await characters.updateCharacterVoiceReferences({
      items: [{ emotion: "happy", id: "v1", lang: "zh", text: "Hi", trigger_tag: "happy" }],
      name: "Nanami",
    });
    await characters.deleteCharacterVoiceReferences({ ids: ["v1"], name: "Nanami" });
    await characters.annotateCharacterVoiceReferences({ name: "Nanami" });
    await characters.smartPickCharacterVoiceReferences({ folderPath: "/tmp/voices", maxCount: 6, name: "Nanami" });
    await characters.cancelCharacterVoiceReferenceTask("vr-task-1");

    expect(platform.backgrounds.save).toHaveBeenCalledWith(background, "Old Room");
    expect(platform.characters.deleteMemories).toHaveBeenCalledWith("Nanami", ["memory-1", "memory-2"]);
    expect(platform.characters.exportMemories).toHaveBeenCalledWith({ name: "Nanami", memoryIds: ["memory-1"] });
    expect(platform.characters.listMemories).toHaveBeenCalledWith("Nanami", { offset: 200, limit: 200 });
    expect(platform.backgrounds.autoLabelImages).toHaveBeenCalledWith("Room", undefined);
    expect(platform.backgrounds.deleteImage).toHaveBeenCalledWith("Room", 1);
    expect(platform.backgrounds.uploadImages).toHaveBeenCalledWith({
      bgTags: "day",
      name: "Room",
      paths: ["/tmp/a.png"],
    });
    expect(platform.characters.save).toHaveBeenCalledWith(character, "Old Nanami");
    expect(platform.characters.importModel).toHaveBeenCalledWith(modelImport);
    expect(platform.characters.saveModelState).toHaveBeenCalledWith(modelState);
    expect(platform.characters.autoLabelSprites).toHaveBeenCalledWith("Nanami", undefined);
    expect(platform.characters.remember).toHaveBeenCalledWith("Nanami", "likes tea");
    expect(platform.characters.previewMemoryImport).toHaveBeenCalledWith("Nanami", [historyFile]);
    expect(platform.characters.importMemories).toHaveBeenCalledWith("Nanami", [historyFile], undefined);
    expect(platform.characters.uploadSpriteVoice).toHaveBeenCalledWith({
      name: "Nanami",
      spriteIndex: 0,
      voicePath: "/tmp/a.wav",
      voiceText: "hello",
    });
    expect(platform.characters.uploadVoiceReferences).toHaveBeenCalledWith({
      name: "Nanami",
      paths: ["/tmp/happy.wav"],
    });
    expect(platform.characters.updateVoiceReferences).toHaveBeenCalledWith({
      items: [{ emotion: "happy", id: "v1", lang: "zh", text: "Hi", trigger_tag: "happy" }],
      name: "Nanami",
    });
    expect(platform.characters.deleteVoiceReferences).toHaveBeenCalledWith({ ids: ["v1"], name: "Nanami" });
    expect(platform.characters.annotateVoiceReferences).toHaveBeenCalledWith({ name: "Nanami" });
    expect(platform.characters.smartPickVoiceReferences).toHaveBeenCalledWith({
      folderPath: "/tmp/voices",
      maxCount: 6,
      name: "Nanami",
    });
    expect(platform.characters.cancelVoiceReferenceTask).toHaveBeenCalledWith("vr-task-1");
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
