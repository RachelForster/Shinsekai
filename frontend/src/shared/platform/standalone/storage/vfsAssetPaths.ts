import { isVfsPath, normalizeVfsPath, relocateVfsBlob, VFS_SCHEME } from "./vfsBlobRegistry";

export function sanitizeVfsFileName(raw: string): string {
  const clean = raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim();
  return clean || "asset.bin";
}

function extractAssetFileName(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, "/").split(/[?#]/)[0];
  const base = sanitizeVfsFileName(clean.split("/").filter(Boolean).pop() || "asset.bin");
  return base.replace(/^\d{13}-\d+-/, "") || base;
}

function allocateUniqueVfsPath(targetDirVfsPrefix: string, fileName: string, usedPaths: Set<string>): string {
  const cleanPrefix = targetDirVfsPrefix.replace(/\/+$/, "");
  const dotIdx = fileName.lastIndexOf(".");
  const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  const ext = dotIdx > 0 ? fileName.slice(dotIdx) : "";
  let candidate = `${cleanPrefix}/${fileName}`;
  let counter = 1;
  while (usedPaths.has(candidate)) {
    candidate = `${cleanPrefix}/${stem}-${counter}${ext}`;
    counter += 1;
  }
  usedPaths.add(candidate);
  return candidate;
}

/** Moves freshly uploaded files into a managed folder; paths that are already managed stay as they are. */
export async function relocatePathsList(
  rawPaths: string[],
  targetDirVfsPrefix: string,
  existingPaths: string[] = [],
): Promise<string[]> {
  const usedPaths = new Set(existingPaths);
  const relocated: string[] = [];
  for (const rawPath of rawPaths) {
    if (!rawPath || !isVfsPath(rawPath)) {
      relocated.push(rawPath);
      continue;
    }
    const normalized = normalizeVfsPath(rawPath);
    if (!normalized.startsWith(`${VFS_SCHEME}uploads/`)) {
      usedPaths.add(normalized);
      relocated.push(normalized);
      continue;
    }
    const targetPath = allocateUniqueVfsPath(targetDirVfsPrefix, extractAssetFileName(normalized), usedPaths);
    relocated.push(await relocateVfsBlob(normalized, targetPath));
  }
  return relocated;
}
