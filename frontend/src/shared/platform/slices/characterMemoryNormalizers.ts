import type {
  CharacterMemory,
  CharacterMemoryBatchDeleteResult,
  CharacterMemoryClarity,
  CharacterMemoryDeleteFailure,
  CharacterMemoryList,
} from "./characterMemoryTypes";

const VALID_CLARITY_TIERS = new Set<CharacterMemoryClarity>(["canon", "clear", "faded", "dormant"]);
const VALID_LIST_STATUSES = new Set<NonNullable<CharacterMemoryList["status"]>>([
  "ready",
  "loading",
  "missing_dependency",
]);

export function normalizeCharacterMemoryRow(row: unknown): CharacterMemory {
  if (row && typeof row === "object") {
    const record = row as Record<string, unknown>;
    const normalized: CharacterMemory = {
      id: String(record.id ?? ""),
      memory: String(record.memory ?? record.content ?? record.text ?? record.gist ?? record.detail ?? ""),
    };
    if (typeof record.detail === "string") normalized.detail = record.detail;
    if (typeof record.gist === "string") normalized.gist = record.gist;
    if (typeof record.clarity === "string" && VALID_CLARITY_TIERS.has(record.clarity as CharacterMemoryClarity)) {
      normalized.clarity = record.clarity as CharacterMemoryClarity;
    }
    if (typeof record.retention === "number" && Number.isFinite(record.retention)) {
      normalized.retention = record.retention;
    }
    if (typeof record.kind === "string") normalized.kind = record.kind;
    if (typeof record.pinned === "boolean") normalized.pinned = record.pinned;
    if (typeof record.scope === "string") normalized.scope = record.scope;
    const slotKey = record.slotKey ?? record.slot_key;
    if (typeof slotKey === "string") normalized.slotKey = slotKey;
    const topicTags = record.topicTags ?? record.topic_tags;
    if (Array.isArray(topicTags)) {
      normalized.topicTags = topicTags.map((item) => String(item ?? "")).filter(Boolean);
    }
    if (Array.isArray(record.entities)) {
      normalized.entities = record.entities.map((item) => String(item ?? "")).filter(Boolean);
    }
    if (typeof record.importance === "number" && Number.isFinite(record.importance)) {
      normalized.importance = record.importance;
    }
    const createdAt = record.createdAt ?? record.created_at;
    if (typeof createdAt === "number" && Number.isFinite(createdAt)) normalized.createdAt = createdAt;
    const eventAt = record.eventAt ?? record.event_at;
    if (eventAt === null || (typeof eventAt === "number" && Number.isFinite(eventAt))) {
      normalized.eventAt = eventAt;
    }
    const lastRecalledAt = record.lastRecalledAt ?? record.last_recalled_at;
    if (typeof lastRecalledAt === "number" && Number.isFinite(lastRecalledAt)) {
      normalized.lastRecalledAt = lastRecalledAt;
    }
    const recallCount = record.recallCount ?? record.recall_count;
    if (typeof recallCount === "number" && Number.isFinite(recallCount)) {
      normalized.recallCount = recallCount;
    }
    const sourceSessionId = record.sourceSessionId ?? record.source_session_id;
    if (typeof sourceSessionId === "string") normalized.sourceSessionId = sourceSessionId;
    return normalized;
  }
  return { id: "", memory: String(row ?? "") };
}

export function normalizeCharacterMemoryList(payload: unknown, fallbackAgentId: string): CharacterMemoryList {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const rawMemories = Array.isArray(record.memories)
    ? record.memories
    : Array.isArray(record.results)
      ? record.results
      : [];
  const memories = rawMemories.map(normalizeCharacterMemoryRow);
  const result: CharacterMemoryList = {
    agentId: String(record.agentId ?? record.agent_id ?? (fallbackAgentId || "user")),
    count: typeof record.count === "number" ? record.count : memories.length,
    memories,
  };
  if (typeof record.total === "number" && Number.isFinite(record.total)) result.total = record.total;
  if (typeof record.offset === "number" && Number.isFinite(record.offset)) result.offset = record.offset;
  if (
    typeof record.status === "string" &&
    VALID_LIST_STATUSES.has(record.status as NonNullable<CharacterMemoryList["status"]>)
  ) {
    result.status = record.status as NonNullable<CharacterMemoryList["status"]>;
  }
  if (record.kind === "missing_dependency") {
    result.kind = "missing_dependency";
    if (!result.status) {
      result.status = "missing_dependency";
    }
  }
  if (typeof record.message === "string") result.message = record.message;
  if (typeof record.error === "string") result.error = record.error;
  const moduleName = record.moduleName ?? record.module_name;
  if (typeof moduleName === "string") result.moduleName = moduleName;
  const packageName = record.packageName ?? record.package_name;
  if (typeof packageName === "string") result.packageName = packageName;
  return result;
}

export function normalizeCharacterMemoryBatchDeleteResult(
  payload: unknown,
  fallbackAgentId: string,
): CharacterMemoryBatchDeleteResult {
  const result: CharacterMemoryBatchDeleteResult = normalizeCharacterMemoryList(payload, fallbackAgentId);
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  if (Array.isArray(record.deleted)) {
    result.deleted = record.deleted.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (Array.isArray(record.failed)) {
    result.failed = record.failed.map((entry): CharacterMemoryDeleteFailure => {
      if (entry && typeof entry === "object") {
        const obj = entry as Record<string, unknown>;
        return {
          memoryId: String(obj.memoryId ?? obj.memory_id ?? "").trim(),
          error: String(obj.error ?? ""),
        };
      }
      return {
        memoryId: "",
        error: String(entry ?? ""),
      };
    });
  }
  return result;
}
