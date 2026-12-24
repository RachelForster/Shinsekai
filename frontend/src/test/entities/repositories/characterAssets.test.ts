import { afterEach, describe, expect, it, vi } from "vitest";

import { sampleConfig } from "../../../shared/platform/sampleData";
import { loadRepositories } from "./loadRepositories";

describe("entity repositories", () => {
  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
    vi.restoreAllMocks();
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
        previewMmdMotion: vi.fn().mockResolvedValue({
          plan: { action: "nod", intensity: 0.5, duration_frames: 60 },
          setting_digest: "",
          vmd_base64: "",
        }),
        saveMmdMotion: vi.fn().mockResolvedValue(character),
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
    const motion = { name: "Nanami", model_path: "/tmp/alice.pmx", prompt: "nod" };
    const preview = await characters.previewMmdMotion(motion);
    expect(platform.characters.previewMmdMotion).toHaveBeenCalledWith(motion);
    const save = {
      name: motion.name,
      model_path: motion.model_path,
      plan: preview.plan,
      setting_digest: preview.setting_digest,
      state: {},
      tag: "nod",
    };
    await expect(characters.saveMmdMotion(save)).resolves.toBe(character);
    expect(platform.characters.saveMmdMotion).toHaveBeenCalledWith(save);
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
});
