import { describe, expect, it } from "vitest";

import GOLDEN_PAYLOADS from "../../../../../test/fixtures/memory_list_responses_golden.json";
import {
  extractMemoryDependencyError,
  isMemoryResponseLoading,
} from "../../../features/character-editor/memoryResponseState";
import { normalizeCharacterMemoryList } from "../../../shared/platform/slices/characterMemoryNormalizers";

describe("characterMemoryNormalizers contract against golden fixtures", () => {
  it("normalizes ready memory lists and preserves pagination metadata", () => {
    const normalized = normalizeCharacterMemoryList(GOLDEN_PAYLOADS.ready, "Fallback");
    expect(normalized.agentId).toBe("Mika");
    expect(normalized.count).toBe(2);
    expect(normalized.total).toBe(2);
    expect(normalized.offset).toBe(0);
    expect(normalized.memories).toHaveLength(2);
    expect(normalized.memories[0]).toMatchObject({
      id: "mem-1",
      clarity: "canon",
      pinned: true,
      topicTags: ["food", "dessert"],
    });
    expect(isMemoryResponseLoading(normalized)).toBe(false);
    expect(extractMemoryDependencyError(normalized)).toBeNull();
  });

  it("preserves loading status and message across HTTP normalization", () => {
    const normalized = normalizeCharacterMemoryList(GOLDEN_PAYLOADS.loading, "Mika");
    expect(normalized.agentId).toBe("Mika");
    expect(normalized.status).toBe("loading");
    expect(normalized.message).toBe("Loading cached ONNX embedding model.");
    expect(normalized.memories).toEqual([]);
    expect(isMemoryResponseLoading(normalized)).toBe(true);
    expect(extractMemoryDependencyError(normalized)).toBeNull();
  });

  it("preserves missing_dependency metadata and classifies dependency errors", () => {
    const normalized = normalizeCharacterMemoryList(GOLDEN_PAYLOADS.missing_dependency, "Mika");
    expect(normalized.status).toBe("missing_dependency");
    expect(normalized.kind).toBe("missing_dependency");
    expect(normalized.moduleName).toBe("onnxruntime");
    expect(normalized.packageName).toBe("onnxruntime");
    expect(normalized.message).toBe("Missing Python module: onnxruntime");
    expect(isMemoryResponseLoading(normalized)).toBe(false);
    expect(extractMemoryDependencyError(normalized)).toEqual({
      kind: "missing_dependency",
      moduleName: "onnxruntime",
      packageName: "onnxruntime",
    });
  });

  it("supports snake_case dependency metadata and infers missing_dependency status from kind", () => {
    const normalized = normalizeCharacterMemoryList(
      {
        agent_id: "Mika",
        kind: "missing_dependency",
        module_name: "onnxruntime",
        package_name: "onnxruntime-gpu",
      },
      "Fallback",
    );
    expect(normalized.status).toBe("missing_dependency");
    expect(normalized.moduleName).toBe("onnxruntime");
    expect(normalized.packageName).toBe("onnxruntime-gpu");
    expect(extractMemoryDependencyError(normalized)).toEqual({
      kind: "missing_dependency",
      moduleName: "onnxruntime",
      packageName: "onnxruntime-gpu",
    });
  });
});
