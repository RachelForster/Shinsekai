import type { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import {
  isSelfPersonaCharacter,
  isSelfPersonaId,
  isSelfPersonaName,
  SELF_PERSONA_ID,
} from "../../playerCharacterOptions";
import type { CharacterMemoryImportResult, CharacterMemoryList, CharactersPlatform } from "./characterTypes";
import { type BrowserPreviewContext, clone, delay, previewMemoryImport, previewTask } from "./previewContext";

type PreviewTranslator = (
  key: Parameters<typeof translateRuntimeMessage>[0],
  values?: Record<string, string | number>,
) => string;

type CharacterMemoryPreviewMethods = Pick<
  CharactersPlatform,
  | "deleteMemory"
  | "deleteMemories"
  | "pinMemory"
  | "awakenMemory"
  | "getMem0Status"
  | "importMemories"
  | "listMemories"
  | "exportMemories"
  | "previewMemoryImport"
  | "searchMemories"
  | "remember"
>;

export function createCharacterMemoryPreviewSlice(
  ctx: BrowserPreviewContext,
  tr: PreviewTranslator,
): CharacterMemoryPreviewMethods {
  const { config } = ctx;
  const characterMemories = new Map<string, CharacterMemoryList>();

  const resolveMemoryAgentId = (rawName?: string): string => {
    const clean = String(rawName ?? "").trim();
    if (!clean) return "user";
    if (isSelfPersonaId(clean) || isSelfPersonaName(clean)) return SELF_PERSONA_ID;
    const matched = config.characters.find((item) => item.name === clean);
    if (matched && isSelfPersonaCharacter(matched)) return SELF_PERSONA_ID;
    return clean;
  };

  return {
    async deleteMemory(name, memoryId) {
      const agentId = resolveMemoryAgentId(name);
      const current = characterMemories.get(agentId) ?? { agentId, count: 0, memories: [] };
      const memories = current.memories.filter((memory) => memory.id !== memoryId);
      const next = { agentId, count: memories.length, memories };
      characterMemories.set(agentId, next);
      return delay(next);
    },
    async deleteMemories(name, memoryIds) {
      const agentId = resolveMemoryAgentId(name);
      const current = characterMemories.get(agentId) ?? { agentId, count: 0, memories: [] };
      const existingIds = new Set(current.memories.map((memory) => memory.id));
      const uniqueIds = Array.from(new Set(memoryIds.map((id) => id.trim()).filter(Boolean)));
      const deleted = uniqueIds.filter((id) => existingIds.has(id));
      const failed = uniqueIds
        .filter((id) => !existingIds.has(id))
        .map((memoryId) => ({ memoryId, error: "memory not found" }));
      const targets = new Set(deleted);
      const memories = current.memories.filter((memory) => !targets.has(memory.id));
      const next = { agentId, count: memories.length, memories };
      characterMemories.set(agentId, next);
      return delay({ ...next, deleted, failed });
    },
    async pinMemory({ memoryId, name, pinned }) {
      const agentId = resolveMemoryAgentId(name);
      const current = await this.listMemories(agentId);
      const memories = current.memories.map((memory) =>
        memory.id === memoryId
          ? {
              ...memory,
              pinned,
              clarity: (pinned ? "canon" : "clear") as "canon" | "clear",
              retention: 1,
            }
          : memory,
      );
      const next = { agentId, count: memories.length, memories };
      characterMemories.set(agentId, next);
      return delay(next);
    },
    async awakenMemory({ memoryId, name }) {
      const agentId = resolveMemoryAgentId(name);
      const current = await this.listMemories(agentId);
      const memories = current.memories.map((memory) =>
        memory.id === memoryId
          ? {
              ...memory,
              clarity: (memory.pinned ? "canon" : "clear") as "canon" | "clear",
              retention: 1,
              recallCount: (memory.recallCount ?? 0) + 1,
            }
          : memory,
      );
      const next = { agentId, count: memories.length, memories };
      characterMemories.set(agentId, next);
      return delay(next);
    },
    getMem0Status: () => delay({ status: "ready" as const }),
    async importMemories(name, items, options) {
      const preview = await previewMemoryImport(items);
      const taskId = `memory-import-${Date.now()}`;
      previewTask<CharacterMemoryImportResult>(
        taskId,
        {
          kind: "character-memory-import",
          message: "Preparing dialogue chunks",
          phase: "preparing",
          title: "Import long-term memories",
        },
        options,
      );
      await delay(undefined, 80);
      previewTask<CharacterMemoryImportResult>(
        taskId,
        {
          kind: "character-memory-import",
          message: "Extracting long-term memories",
          phase: "extracting",
          progress: 0.55,
          status: "running",
          title: "Import long-term memories",
        },
        options,
      );
      await delay(undefined, 120);
      const memories = items.map((item, index) => `Imported memory ${index + 1} from ${item.name}`);
      const agentId = resolveMemoryAgentId(name);
      const current = characterMemories.get(agentId) ?? { agentId, count: 0, memories: [] };
      const nextMemories = [
        ...current.memories,
        ...memories.map((memory, index) => ({ id: `${agentId}-import-${Date.now()}-${index}`, memory })),
      ];
      characterMemories.set(agentId, { agentId, count: nextMemories.length, memories: nextMemories });
      const result: CharacterMemoryImportResult = {
        chunkCount: preview.chunkCount,
        duplicateCount: 0,
        estimatedTotalTokens: preview.estimatedTotalTokens,
        extractedCount: memories.length,
        fileCount: preview.fileCount,
        memories,
        savedCount: memories.length,
      };
      previewTask(
        taskId,
        {
          kind: "character-memory-import",
          message: "Memory import complete",
          phase: "completed",
          progress: 1,
          result,
          status: "succeeded",
          title: "Import long-term memories",
        },
        options,
      );
      return clone(result);
    },
    async listMemories(name, options) {
      const agentId = resolveMemoryAgentId(name);
      const existing = characterMemories.get(agentId) ?? {
        agentId,
        count: 1,
        memories: [{ id: `${agentId}-preview`, memory: tr("plat.preview.char.memorySample") }],
      };
      characterMemories.set(agentId, existing);
      if (options?.offset === undefined && options?.limit === undefined) {
        return delay(existing);
      }
      const offset = Math.max(0, options?.offset ?? 0);
      const limit = Math.max(1, options?.limit ?? 200);
      const memories = existing.memories.slice(offset, offset + limit);
      return delay({ agentId, count: memories.length, memories, offset, total: existing.memories.length });
    },
    async exportMemories({ memoryIds, name }) {
      const agentId = resolveMemoryAgentId(name);
      const existing = await this.listMemories(agentId);
      const wanted = memoryIds?.length ? new Set(memoryIds) : null;
      const memories = wanted ? existing.memories.filter((memory) => wanted.has(memory.id)) : existing.memories;
      const text = [
        `# ${agentId}`,
        `# ${memories.length}`,
        "",
        ...memories.map((m, i) => `${i + 1}. ${m.gist?.trim() || m.memory}`),
      ].join("\n");
      return delay({ agentId, count: memories.length, text });
    },
    previewMemoryImport: (_name, items) => previewMemoryImport(items),
    async searchMemories({ limit = 200, name, query }) {
      const agentId = resolveMemoryAgentId(name);
      const existing = await this.listMemories(agentId);
      const normalizedQuery = query.trim().toLowerCase();
      const memories = normalizedQuery
        ? existing.memories.filter((memory) => memory.memory.toLowerCase().includes(normalizedQuery))
        : existing.memories;
      const limitedMemories = memories.slice(0, limit);
      return delay({ agentId, count: limitedMemories.length, memories: limitedMemories });
    },
    async remember(name, content, options) {
      const agentId = resolveMemoryAgentId(name);
      const current = characterMemories.get(agentId) ?? { agentId, count: 0, memories: [] };
      const memoryItem = options?.pinned
        ? {
            id: `${agentId}-${Date.now()}`,
            memory: content,
            detail: content,
            gist: options.gistText?.trim() || content,
            pinned: true,
            clarity: "canon" as const,
            retention: 1,
          }
        : { id: `${agentId}-${Date.now()}`, memory: content };
      const memories = [...current.memories, memoryItem];
      const next = { agentId, count: memories.length, memories };
      characterMemories.set(agentId, next);
      return delay(next);
    },
  };
}
