import type { SpriteMouthManifest } from "../../../assets/spriteMouth";
import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import type { Character } from "../../slices/characterTypes";
import {
  getVfsBlobAsync,
  guessMimeTypeFromPath,
  isVfsPath,
  putVfsBlob,
  resolveVfsUrl,
} from "../storage/vfsBlobRegistry";

export const DEFAULT_CHARACTER_COLOR = "#5b8def";
const RESERVED_CHARACTER_PACKAGE_KEYS = new Set([
  "id",
  "display_name",
  "is_builtin",
  "pinned",
  "undeletable",
  "__proto__",
  "constructor",
  "prototype",
]);
export const textDecoder = new TextDecoder("utf-8", { fatal: false });
export const textEncoder = new TextEncoder();

export function passthroughCharacterFields(source: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (RESERVED_CHARACTER_PACKAGE_KEYS.has(key) || value === undefined) continue;
    result[key] = value;
  }
  return result;
}

export function baseName(pathOrUrl: string): string {
  const clean = pathOrUrl.replace(/\\/g, "/").split("?")[0].split("#")[0];
  return clean.split("/").filter(Boolean).pop() ?? "";
}

export function parentDir(path: string): string {
  const clean = path.replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(0, idx) : "";
}

export function joinPosix(...parts: string[]): string {
  return parts
    .flatMap((p) => p.replace(/\\/g, "/").split("/"))
    .filter((seg) => seg && seg !== ".")
    .join("/");
}

const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;
const URL_SCHEME_RE = /^(https?|vfs|blob|data):/i;

export function normalizeSafePackageRelPath(rawPath: string): string | null {
  let clean = rawPath.replace(/\\/g, "/").trim();
  while (clean.startsWith("./")) {
    clean = clean.slice(2);
  }
  if (
    !clean ||
    clean.includes("\0") ||
    clean.startsWith("/") ||
    WINDOWS_DRIVE_RE.test(clean) ||
    URL_SCHEME_RE.test(clean)
  ) {
    return null;
  }
  const parts = clean.split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  return parts.join("/");
}

export function extractArchiveRelativePath(entryPath: string, rootPrefix: string): string | null {
  const entryNorm = normalizeSafePackageRelPath(entryPath);
  const rootNorm = joinPosix(rootPrefix);
  if (!entryNorm) return null;
  if (!rootNorm) return entryNorm;
  if (!entryNorm.toLowerCase().startsWith(`${rootNorm.toLowerCase()}/`)) {
    return null;
  }
  return normalizeSafePackageRelPath(entryNorm.slice(rootNorm.length + 1));
}

export function vfsRelativePathUnder(vfsPath: string, category: "sprites" | "speech" | "transitions"): string | null {
  const clean = String(vfsPath ?? "").trim();
  if (!clean) return null;
  const match = /^vfs:\/\/characters\/[^/]+\/([^/]+)\/(.+)$/.exec(clean);
  if (!match || match[1] !== category) {
    return null;
  }
  return normalizeSafePackageRelPath(match[2]);
}

export function resolveNameConflict(rawName: string, existingNames: Set<string>): string {
  const base = rawName.trim() || translateRuntimeMessage("plat.standalone.importedCharDefault");
  if (!existingNames.has(base)) {
    return base;
  }
  let counter = 1;
  let candidate = translateRuntimeMessage("plat.standalone.nameConflictSuffix", { base, count: counter });
  while (existingNames.has(candidate)) {
    counter += 1;
    candidate = translateRuntimeMessage("plat.standalone.nameConflictSuffix", { base, count: counter });
  }
  return candidate;
}

export function resolvePrefixConflict(rawPrefix: string, existingPrefixes: Set<string>): string {
  const sanitized = rawPrefix.trim().replace(/[\\/:*?"<>|\s]+/g, "_") || "character";
  if (!existingPrefixes.has(sanitized)) {
    return sanitized;
  }
  let counter = 1;
  let candidate = `${sanitized}${counter}`;
  while (existingPrefixes.has(candidate)) {
    counter += 1;
    candidate = `${sanitized}${counter}`;
  }
  return candidate;
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== "undefined") {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read Blob"));
      reader.readAsArrayBuffer(blob);
    });
  }
  if (typeof Response !== "undefined") {
    return new Uint8Array(await new Response(blob).arrayBuffer());
  }
  throw new Error("Blob reading is unsupported in this environment.");
}

export async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") {
    return blob.text();
  }
  return textDecoder.decode(await readBlobBytes(blob));
}

export async function toBytes(source: File | Blob | ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return readBlobBytes(source);
}

export function findEntryBytes(
  entries: Map<string, Uint8Array>,
  candidates: string[],
): { path: string; bytes: Uint8Array } | undefined {
  for (const candidate of candidates) {
    const clean = candidate.replace(/\\/g, "/").replace(/^\.\//, "");
    const exact = entries.get(clean);
    if (exact) return { path: clean, bytes: exact };
    const lower = clean.toLowerCase();
    for (const [k, v] of entries.entries()) {
      if (k.toLowerCase() === lower) {
        return { path: k, bytes: v };
      }
    }
  }
  return undefined;
}

export function findEntryByBasenameUnderPrefix(
  entries: Map<string, Uint8Array>,
  folderPrefix: string,
  targetName: string,
): { path: string; bytes: Uint8Array } | undefined {
  const normalizedTarget = baseName(targetName).toLowerCase();
  if (!normalizedTarget) return undefined;
  const normPrefix = folderPrefix.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  for (const [entryPath, bytes] of entries.entries()) {
    const lowerPath = entryPath.toLowerCase();
    if (normPrefix && !lowerPath.startsWith(`${normPrefix}/`)) {
      continue;
    }
    if (baseName(entryPath).toLowerCase() === normalizedTarget) {
      return { path: entryPath, bytes };
    }
  }
  return undefined;
}

export function resolveArchiveMediaEntry(
  entries: Map<string, Uint8Array>,
  category: "sprites" | "speech",
  originalPrefix: string,
  rawPath: string,
  altCategory?: "sprites" | "speech",
): { path: string; bytes: Uint8Array; relPath: string } | undefined {
  const safeRel = normalizeSafePackageRelPath(rawPath);
  const fallbackBase = baseName(rawPath);
  const candidateSet = new Set<string>();
  const addCandidate = (value: string) => {
    if (value) candidateSet.add(value);
  };

  if (safeRel) {
    addCandidate(joinPosix(category, originalPrefix, safeRel));
    if (altCategory) addCandidate(joinPosix(altCategory, originalPrefix, safeRel));
  }
  if (fallbackBase) {
    addCandidate(joinPosix(category, originalPrefix, fallbackBase));
    if (altCategory) addCandidate(joinPosix(altCategory, originalPrefix, fallbackBase));
  }
  if (safeRel) {
    addCandidate(safeRel);
  }

  const found =
    findEntryBytes(entries, Array.from(candidateSet)) ??
    (fallbackBase ? findEntryByBasenameUnderPrefix(entries, category, fallbackBase) : undefined);
  if (!found) {
    return undefined;
  }

  const relPath =
    extractArchiveRelativePath(found.path, joinPosix(category, originalPrefix)) ??
    (altCategory ? extractArchiveRelativePath(found.path, joinPosix(altCategory, originalPrefix)) : null) ??
    extractArchiveRelativePath(found.path, category) ??
    (altCategory ? extractArchiveRelativePath(found.path, altCategory) : null) ??
    normalizeSafePackageRelPath(found.path) ??
    safeRel ??
    normalizeSafePackageRelPath(fallbackBase);

  if (!relPath) {
    return undefined;
  }
  return { ...found, relPath };
}

function buildPortableMouthManifestPath(prefix: string, mouthSyncRelative: string): string {
  const cleanRel = mouthSyncRelative.replace(/\\/g, "/").replace(/^\.\//, "");
  return `vfs://characters/${prefix}/${cleanRel}.portable.json`;
}

export async function storeMouthSyncBundle(
  entries: Map<string, Uint8Array>,
  originalPrefix: string,
  newPrefix: string,
  mouthSyncRel: string,
): Promise<string | null> {
  const cleanRel = mouthSyncRel.replace(/\\/g, "/").replace(/^\.\//, "");
  const sourceManifest = findEntryBytes(entries, [joinPosix("sprites", originalPrefix, cleanRel), cleanRel]);
  if (!sourceManifest) return null;

  let parsedManifest: SpriteMouthManifest;
  try {
    parsedManifest = JSON.parse(textDecoder.decode(sourceManifest.bytes)) as SpriteMouthManifest;
  } catch {
    return null;
  }

  // Persist raw portable manifest so export can reconstruct exact PNG relative paths
  await putVfsBlob(buildPortableMouthManifestPath(newPrefix, cleanRel), sourceManifest.bytes, {
    mimeType: "application/json",
    persist: true,
  });

  const manifestDirInZip = parentDir(sourceManifest.path);
  const resolvedMouths = { ...parsedManifest.mouths };

  for (const pose of ["closed", "half", "open"] as const) {
    const rawRel = parsedManifest.mouths?.[pose];
    if (!rawRel) continue;
    const targetZipPath = joinPosix(manifestDirInZip, rawRel);
    const pngEntry = findEntryBytes(entries, [targetZipPath, joinPosix("sprites", originalPrefix, rawRel)]);
    if (!pngEntry) continue;

    const mouthDirRel = parentDir(cleanRel);
    const vfsPngPath = `vfs://characters/${newPrefix}/${joinPosix(mouthDirRel, rawRel)}`;
    const blobUrl = await putVfsBlob(vfsPngPath, pngEntry.bytes, {
      mimeType: guessMimeTypeFromPath(vfsPngPath, "image/png"),
      persist: true,
    });
    resolvedMouths[pose] = blobUrl;
  }

  const hydratedManifest: SpriteMouthManifest = {
    ...parsedManifest,
    mouths: resolvedMouths,
  };
  const vfsManifestPath = `vfs://characters/${newPrefix}/${cleanRel}`;
  await putVfsBlob(vfsManifestPath, textEncoder.encode(JSON.stringify(hydratedManifest)), {
    mimeType: "application/json",
    persist: true,
  });

  return vfsManifestPath;
}

/**
 * Refreshes `blob:` ObjectURLs inside stored mouth-sync manifests on startup after
 * `hydrateVfsBlobs()`, because `blob:` URLs expire across browser page reloads.
 */
export async function refreshCharacterMouthManifestUrls(characters: Character[]): Promise<void> {
  for (const char of characters) {
    for (const sprite of char.sprites ?? []) {
      const mouthPath = sprite.mouth_sync;
      if (!mouthPath || !isVfsPath(mouthPath)) continue;

      const manifestBlob = await getVfsBlobAsync(mouthPath);
      if (!manifestBlob) continue;
      let parsed: SpriteMouthManifest;
      try {
        parsed = JSON.parse(await readBlobText(manifestBlob)) as SpriteMouthManifest;
      } catch {
        continue;
      }

      const portableBlob = await getVfsBlobAsync(`${mouthPath}.portable.json`);
      let portableMouths: Partial<Record<"closed" | "half" | "open", string>> = {};
      if (portableBlob) {
        try {
          const rawPortable = JSON.parse(await readBlobText(portableBlob)) as SpriteMouthManifest;
          portableMouths = rawPortable.mouths ?? {};
        } catch {
          // Ignore malformed portable manifest
        }
      }

      const manifestDir = parentDir(mouthPath);
      const nextMouths = { ...parsed.mouths };
      let changed = false;

      for (const pose of ["closed", "half", "open"] as const) {
        const relName = portableMouths[pose] || parsed.mouths?.[pose];
        if (!relName) continue;
        if (relName.startsWith("vfs://")) {
          const url = resolveVfsUrl(relName);
          if (url && url !== nextMouths[pose]) {
            nextMouths[pose] = url;
            changed = true;
          }
          continue;
        }
        if (!relName.startsWith("blob:") && !relName.startsWith("data:") && !relName.startsWith("http")) {
          const vfsPngPath = `${manifestDir}/${relName}`;
          const url = resolveVfsUrl(vfsPngPath);
          if (url.startsWith("blob:")) {
            nextMouths[pose] = url;
            changed = true;
          }
        }
      }

      if (changed) {
        await putVfsBlob(mouthPath, textEncoder.encode(JSON.stringify({ ...parsed, mouths: nextMouths })), {
          mimeType: "application/json",
          persist: true,
        });
      }
    }
  }
}

export function normalizeRelationGraph(rawGraph: unknown, oldName: string, newName: string) {
  if (!rawGraph || typeof rawGraph !== "object") {
    return { nodes: [], edges: [] };
  }
  const graph = rawGraph as {
    nodes?: Array<{ key?: string }>;
    edges?: Array<{ source?: string; target?: string; temperature?: number; content?: string }>;
  };
  const nodes = Array.isArray(graph.nodes)
    ? graph.nodes
        .filter((n) => typeof n?.key === "string" && n.key.trim())
        .map((n) => ({
          key: oldName !== newName && n.key === oldName ? newName : String(n.key),
        }))
    : [];
  const edges = Array.isArray(graph.edges)
    ? graph.edges
        .filter((e) => typeof e?.source === "string" && typeof e?.target === "string")
        .map((e) => ({
          source: oldName !== newName && e.source === oldName ? newName : String(e.source),
          target: oldName !== newName && e.target === oldName ? newName : String(e.target),
          temperature: typeof e.temperature === "number" ? e.temperature : 0,
          content: typeof e.content === "string" ? e.content : "",
        }))
    : [];
  return { nodes, edges };
}

export async function readAssetBytes(pathOrUrl: string): Promise<Uint8Array | null> {
  if (!pathOrUrl) return null;
  if (isVfsPath(pathOrUrl)) {
    const blob = await getVfsBlobAsync(pathOrUrl);
    if (!blob) return null;
    return readBlobBytes(blob);
  }
  const resolved = resolveVfsUrl(pathOrUrl);
  if (typeof fetch !== "undefined" && resolved) {
    try {
      const resp = await fetch(resolved);
      if (resp.ok) {
        return new Uint8Array(await resp.arrayBuffer());
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === "undefined") {
    return;
  }
  try {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke failure
      }
    }, 2000);
  } catch {
    // Non-DOM or blocked download fallback handled by caller
  }
}
