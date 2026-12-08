import type { CharacterMemoryList } from "../../shared/platform/types";

export const MEMORY_LOADING_POLL_MS = 1500;

export interface MemoryDependencyError {
  kind: "missing_dependency";
  moduleName: string;
  packageName: string;
}

export function extractMemoryDependencyError(
  data: CharacterMemoryList | null | undefined,
): MemoryDependencyError | null {
  if (!data) {
    return null;
  }
  const record = data as unknown as Record<string, unknown>;
  if (data.kind === "missing_dependency" || data.status === "missing_dependency") {
    return {
      kind: "missing_dependency",
      moduleName: String(data.moduleName ?? record.module_name ?? ""),
      packageName: String(data.packageName ?? record.package_name ?? ""),
    };
  }
  return null;
}

export function isMemoryResponseLoading(data: CharacterMemoryList | null | undefined): boolean {
  return Boolean(data && data.status === "loading" && !extractMemoryDependencyError(data));
}
