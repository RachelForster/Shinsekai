import type { HttpTransport } from "../httpTransport";
import { normalizeCharacterMemoryBatchDeleteResult, normalizeCharacterMemoryList } from "./characterMemoryNormalizers";
import type {
  AutoGroupSpritesResult,
  AvatarRuntimesPlatform,
  AvatarRuntimeStatus,
  Character,
  CharacterBriefBatchResult,
  CharacterBriefResult,
  CharacterMemory,
  CharacterMemoryImportPreview,
  CharacterMemoryImportResult,
  CharacterRelationGraph,
  CharacterRelationPlatform,
  CharacterSettingResult,
  CharactersPlatform,
  CharacterTranslateResult,
  GeneratedCharacterSprite,
  GeneratedSpriteMouth,
  GeneratedSpriteTransition,
  ImportedCharacter,
  Mem0Status,
  MmdMotionPreview,
  SpriteMouthSetup,
  SpritePromptPair,
  SpriteTransitionAnalysis,
} from "./characterTypes";
import { createCharacterVoiceReferencesHttpPlatform } from "./characterVoiceReferencesHttp";
import type { ImageAutoLabelResult, TaskSnapshot } from "./taskTypes";

export function createCharacterRelationHttpPlatform(transport: HttpTransport): CharacterRelationPlatform {
  const { requestJson } = transport;

  return {
    getRelationGraph: (owner) =>
      requestJson<CharacterRelationGraph>(`/api/character-relations/graphs/${encodeURIComponent(owner)}`),
    applyRelationChanges: (owner, operations) =>
      requestJson<CharacterRelationGraph>(`/api/character-relations/graphs/${encodeURIComponent(owner)}/changes`, {
        method: "POST",
        body: JSON.stringify({ operations }),
      }),
  };
}

export function createAvatarRuntimesHttpPlatform(transport: HttpTransport): AvatarRuntimesPlatform {
  const { requestJson, waitForTask } = transport;

  return {
    status: (format) =>
      requestJson<AvatarRuntimeStatus>(`/api/avatar/runtime/${encodeURIComponent(format)}/status`, {
        method: "POST",
        body: "{}",
      }),
    async prepare(format, input) {
      const task = await requestJson<TaskSnapshot<unknown>>(
        `/api/avatar/runtime/${encodeURIComponent(format)}/prepare`,
        { method: "POST", body: JSON.stringify(input) },
      );
      return waitForTask(task);
    },
    async install(format, input) {
      const task = await requestJson<TaskSnapshot<AvatarRuntimeStatus>>(
        `/api/avatar/runtime/${encodeURIComponent(format)}/install`,
        { method: "POST", body: JSON.stringify(input) },
      );
      return waitForTask(task);
    },
  };
}

export function createCharactersHttpPlatform(transport: HttpTransport): CharactersPlatform {
  const { encodePath, exportPackage, isFileList, requestJson, uploadFiles, waitForTask } = transport;

  return {
    getSpriteMouthSetup: () => requestJson("/api/characters/sprites/mouth/status", { method: "POST", body: "{}" }),
    configureSpriteMouth: (input) =>
      requestJson("/api/characters/sprites/mouth/configure", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    importSpriteMouthModels: (input) =>
      requestJson("/api/characters/sprites/mouth/models/import", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    async downloadSpriteMouthModels(options) {
      const task = await requestJson<TaskSnapshot<SpriteMouthSetup>>("/api/characters/sprites/mouth/models/download", {
        method: "POST",
        body: "{}",
      });
      return waitForTask(task, options);
    },
    async installSpriteMouthRuntime(options) {
      const task = await requestJson<TaskSnapshot<SpriteMouthSetup>>("/api/characters/sprites/mouth/runtime/install", {
        method: "POST",
        body: "{}",
      });
      return waitForTask(task, options);
    },
    async generateSpriteMouth(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedSpriteMouth>>("/api/characters/sprites/mouth/generate", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return waitForTask(task, options);
    },
    readSpriteMouth: (path) =>
      requestJson("/api/characters/sprites/mouth/read", { method: "POST", body: JSON.stringify({ path }) }),
    saveSpriteMouths: (input) =>
      requestJson("/api/characters/sprites/mouth/save", { method: "POST", body: JSON.stringify(input) }),
    removeSpriteMouth: (input) =>
      requestJson("/api/characters/sprites/mouth/remove", { method: "POST", body: JSON.stringify(input) }),
    async planSprites(input, options) {
      const task = await requestJson<TaskSnapshot<{ items: SpritePromptPair[] }>>("/api/characters/sprites/plan", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return waitForTask(task, options);
    },
    async renderSprite(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedCharacterSprite>>("/api/characters/sprites/render", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return waitForTask(task, options);
    },
    async animateSprite(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedCharacterSprite>>("/api/characters/sprites/animate", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return waitForTask(task, options);
    },
    async analyzeSpriteTransitions(input, options) {
      const task = await requestJson<TaskSnapshot<SpriteTransitionAnalysis>>(
        "/api/characters/sprites/transitions/analyze",
        { method: "POST", body: JSON.stringify(input) },
      );
      return waitForTask(task, options);
    },
    async generateSpriteTransition(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedSpriteTransition>>(
        "/api/characters/sprites/transitions/generate",
        { method: "POST", body: JSON.stringify(input) },
      );
      return waitForTask(task, options);
    },
    saveSpriteTransitions: (input) =>
      requestJson<Character>("/api/characters/sprites/transitions/save", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    async captureSpriteFrame(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedCharacterSprite>>("/api/characters/sprites/frame", {
        method: "POST",
        body: JSON.stringify(input),
      });
      return waitForTask(task, options);
    },
    async removeSpriteBackground(input, options) {
      const task = await requestJson<TaskSnapshot<GeneratedCharacterSprite>>(
        "/api/characters/sprites/remove-background",
        { method: "POST", body: JSON.stringify(input) },
      );
      return waitForTask(task, options);
    },
    importGeneratedSprites: (input) =>
      requestJson<Character>("/api/characters/sprites/import-generated", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    previewMmdMotion: async (input) => {
      const task = await requestJson<TaskSnapshot<MmdMotionPreview>>("/api/characters/model/mmd-motion/preview", {
        body: JSON.stringify(input),
        method: "POST",
      });
      return waitForTask(task);
    },
    saveMmdMotion: (input) =>
      requestJson<Character>("/api/characters/model/mmd-motion/save", { body: JSON.stringify(input), method: "POST" }),
    importModelStates: async (input) => {
      const task = await requestJson<TaskSnapshot<Character>>("/api/characters/model/states/import", {
        body: JSON.stringify(input),
        method: "POST",
      });
      return waitForTask(task);
    },
    bootstrapModelStates: (input) =>
      requestJson<Character>("/api/characters/model/states/bootstrap", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    importModel: async (input) => {
      const task = await requestJson<TaskSnapshot<Character>>("/api/characters/model/import", {
        body: JSON.stringify(input),
        method: "POST",
      });
      return waitForTask(task);
    },
    deleteModelStates: (input) =>
      requestJson<Character>("/api/characters/model/states/delete", { body: JSON.stringify(input), method: "POST" }),
    saveModelState: (input) =>
      requestJson<Character>("/api/characters/model/state", { body: JSON.stringify(input), method: "POST" }),
    async annotateModelPreview({ name, avatarType, modelPath, file }, options) {
      const query = new URLSearchParams({ avatar_type: avatarType, model_path: modelPath });
      const task = await uploadFiles<TaskSnapshot<{ tags: string }>>(
        `/api/characters/${encodePath(name)}/model/annotate?${query}`,
        [file],
      );
      return waitForTask(task, options);
    },
    cancelModelPreviewAnnotation: (taskId) =>
      requestJson(`/api/tasks/${encodePath(taskId)}/cancel`, { method: "POST" }),
    autoLabelSprites: async (name, options) => {
      const task = await requestJson<TaskSnapshot<ImageAutoLabelResult>>("/api/characters/sprites/auto-label", {
        body: JSON.stringify({ name }),
        method: "POST",
      });
      return waitForTask(task, options);
    },
    delete: async (name, id) => {
      const query = id ? "?id=" + encodeURIComponent(id) : "";
      await requestJson(`/api/characters/${encodePath(name)}${query}`, { method: "DELETE" });
    },
    deletionGuard: (id, action) =>
      requestJson<{ locked: boolean; ok: boolean }>("/api/characters/deletion-guard", {
        method: "POST",
        body: JSON.stringify({ id, action }),
      }),
    listDeletionLocks: async () => {
      const result = await requestJson<{ ids?: string[]; ok?: boolean }>("/api/characters/deletion-guard", {
        method: "POST",
        body: JSON.stringify({ action: "list" }),
      });
      return Array.isArray(result.ids) ? result.ids : [];
    },
    resetSelfPersona: () =>
      requestJson<{ character: Character; filesRemain: boolean }>("/api/characters/self/reset", { method: "POST" }),
    deleteMemory: async (name, memoryId, options) => {
      const payload: Record<string, unknown> = { memoryId, name };
      if (options?.sessionId !== undefined) payload.sessionId = options.sessionId;
      const result = await requestJson<unknown>("/api/characters/memories/delete", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    deleteMemories: async (name, memoryIds, options) => {
      const payload: Record<string, unknown> = { memoryIds, name };
      if (options?.sessionId !== undefined) payload.sessionId = options.sessionId;
      const result = await requestJson<unknown>("/api/characters/memories/delete-batch", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryBatchDeleteResult(result, name);
    },
    pinMemory: async ({ memoryId, name, pinned, sessionId }) => {
      const payload: Record<string, unknown> = { memoryId, name, pinned };
      if (sessionId !== undefined) payload.sessionId = sessionId;
      const result = await requestJson<unknown>("/api/characters/memories/pin", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    awakenMemory: async ({ memoryId, name, sessionId }) => {
      const payload: Record<string, unknown> = { memoryId, name };
      if (sessionId !== undefined) payload.sessionId = sessionId;
      const result = await requestJson<unknown>("/api/characters/memories/awaken", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    deleteSpriteVoice: (name, spriteIndex) =>
      requestJson<Character>("/api/characters/sprite-voice/delete", {
        body: JSON.stringify({ name, spriteIndex }),
        method: "POST",
      }),
    deleteAllSprites: (name) =>
      requestJson<Character>("/api/characters/sprites/delete-all", {
        body: JSON.stringify({ name }),
        method: "POST",
      }),
    deleteSprite: (name, spriteIndex) =>
      requestJson<Character>("/api/characters/sprites/delete", {
        body: JSON.stringify({ name, spriteIndex }),
        method: "POST",
      }),
    export: (name) => exportPackage("characters", name),
    ensureBriefs: (names) =>
      requestJson<CharacterBriefBatchResult>("/api/characters/ensure-briefs", {
        body: JSON.stringify({ names }),
        method: "POST",
      }),
    generateBrief: (input) =>
      requestJson<CharacterBriefResult>("/api/characters/ai-brief", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    generateSetting: (input) =>
      requestJson<CharacterSettingResult>("/api/characters/ai-setting", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    import: (items) => {
      if (isFileList(items)) {
        return uploadFiles<ImportedCharacter[]>("/api/characters/import-upload", items);
      }
      return requestJson<ImportedCharacter[]>("/api/characters/import", {
        body: JSON.stringify({ paths: items }),
        method: "POST",
      });
    },
    getMem0Status: () =>
      requestJson<Mem0Status>("/api/characters/memories/status", {
        body: "{}",
        method: "POST",
      }),
    importMemories: async (name, items, options) => {
      const task = await uploadFiles<TaskSnapshot<CharacterMemoryImportResult>>(
        `/api/characters/memories/import-upload?name=${encodeURIComponent(name)}`,
        items,
      );
      return waitForTask(task, options);
    },
    list: () => requestJson<Character[]>("/api/characters"),
    revision: () => requestJson<string>("/api/characters?view=revision"),
    listMemories: async (name, options) => {
      const payload: Record<string, unknown> = { name };
      if (options?.sessionId !== undefined) payload.sessionId = options.sessionId;
      if (options?.offset !== undefined) payload.offset = options.offset;
      if (options?.limit !== undefined) payload.limit = options.limit;
      const result = await requestJson<unknown>("/api/characters/memories/list", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    exportMemories: async ({ labels, memoryIds, name, sessionId }) => {
      const payload: Record<string, unknown> = { name };
      if (memoryIds?.length) payload.memoryIds = memoryIds;
      if (labels) payload.labels = labels;
      if (sessionId !== undefined) payload.sessionId = sessionId;
      const result = await requestJson<Record<string, unknown>>("/api/characters/memories/export", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return {
        agentId: String(result?.agentId ?? name),
        count: typeof result?.count === "number" ? result.count : 0,
        text: typeof result?.text === "string" ? result.text : "",
      };
    },
    previewMemoryImport: (name, items) => {
      return uploadFiles<CharacterMemoryImportPreview>(
        `/api/characters/memories/import-preview-upload?name=${encodeURIComponent(name)}`,
        items,
      );
    },
    searchMemories: async ({ limit = 200, memoryMode, name, query, sessionId }) => {
      const payload: Record<string, unknown> = { characterName: name, limit, query };
      if (sessionId !== undefined) payload.sessionId = sessionId;
      if (memoryMode !== undefined) payload.memoryMode = memoryMode;
      const result = await requestJson<unknown>("/api/memory/search", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    remember: async (name, content, options) => {
      const payload: Record<string, unknown> = { content, name };
      if (options?.pinned !== undefined) payload.pinned = options.pinned;
      if (options?.gistText !== undefined) payload.gistText = options.gistText;
      if (options?.slotKey !== undefined) payload.slotKey = options.slotKey;
      if (options?.kind !== undefined) payload.kind = options.kind;
      if (options?.sessionId !== undefined) payload.sessionId = options.sessionId;
      const result = await requestJson<unknown>("/api/characters/memories/add", {
        body: JSON.stringify(payload),
        method: "POST",
      });
      return normalizeCharacterMemoryList(result, name);
    },
    save: (character, originalName) =>
      requestJson<Character>("/api/characters", {
        body: JSON.stringify({
          ...(character.id ? { id: character.id } : {}),
          character,
          originalName,
        }),
        method: "POST",
      }),
    saveEmotionTags: (name, emotionTags) =>
      requestJson<Character>("/api/characters/emotion-tags", {
        body: JSON.stringify({ emotionTags, name }),
        method: "POST",
      }),
    saveSpriteScale: (name, scale) =>
      requestJson<Character>("/api/characters/sprite-scale", {
        body: JSON.stringify({ name, scale }),
        method: "POST",
      }),
    saveSpriteGroups: (input) =>
      requestJson<Character>("/api/characters/sprites/groups", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    autoGroupSprites: (input) =>
      requestJson<AutoGroupSpritesResult>("/api/characters/sprites/auto-group", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    saveSpriteVoiceText: (name, spriteIndex, voiceText) =>
      requestJson<Character>("/api/characters/sprite-voice/text", {
        body: JSON.stringify({ name, spriteIndex, voiceText }),
        method: "POST",
      }),
    saveSpriteVoiceType: (name, spriteIndex, voiceType) =>
      requestJson<Character>("/api/characters/sprite-voice/voice-type", {
        body: JSON.stringify({ name, spriteIndex, voiceType }),
        method: "POST",
      }),
    translateFields: (input) =>
      requestJson<CharacterTranslateResult>("/api/characters/translate", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    uploadSprites: (input) =>
      requestJson<Character>("/api/characters/sprites/upload", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    uploadSpriteVoice: (input) =>
      requestJson<Character>("/api/characters/sprite-voice/upload", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    ...createCharacterVoiceReferencesHttpPlatform(transport),
  };
}
