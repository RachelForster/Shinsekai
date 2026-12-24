import { afterEach, describe, expect, it, vi } from "vitest";

import { sampleConfig, sampleTemplates } from "../../../shared/platform/sampleData";
import { loadRepositories } from "./loadRepositories";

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
        saveSession: vi.fn().mockResolvedValue({ characterNames: ["Nanami"], templateId: "default" }),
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
});
