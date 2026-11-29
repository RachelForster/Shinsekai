import { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import {
  DEFAULT_CHAT_THEME_ID,
  type ChatThemeAssetEntry,
  type ChatThemeAssetKind,
  type ChatThemeExportResult,
  type ChatThemeManifest,
  type ChatThemeSummary,
} from "../../theme/chatTheme";
import { sampleChatThemeManifests } from "../sampleData";
import { synthesizePreviewChatTheme } from "./chatPreviewThemeSynth";
import type { ChatPlatform } from "./chatTypes";
import { type BrowserPreviewContext, builtinChatThemeAssetUrls, clone, delay } from "./previewContext";

type ChatPreviewThemeKeys =
  | "listThemes"
  | "getThemeManifest"
  | "getActiveThemeId"
  | "setActiveThemeId"
  | "uploadTheme"
  | "saveTheme"
  | "deleteTheme"
  | "listThemeAssets"
  | "uploadThemeAsset"
  | "deleteThemeAsset"
  | "exportTheme"
  | "generateTheme";

type PreviewTranslator = (
  key: Parameters<typeof translateRuntimeMessage>[0],
  values?: Record<string, string | number>,
) => string;

const THEME_ASSET_EXT_KINDS: Readonly<Record<string, ChatThemeAssetKind>> = {
  gif: "image",
  jpeg: "image",
  jpg: "image",
  mp3: "audio",
  ogg: "audio",
  otf: "font",
  png: "image",
  svg: "image",
  ttf: "font",
  wav: "audio",
  webp: "image",
  woff: "font",
  woff2: "font",
};

function classifyAssetExtension(nameOrPath: string): ChatThemeAssetKind | null {
  const dotIndex = nameOrPath.lastIndexOf(".");
  if (dotIndex < 0) {
    return null;
  }
  const ext = nameOrPath.slice(dotIndex + 1).toLowerCase();
  return THEME_ASSET_EXT_KINDS[ext] ?? null;
}

function sanitizeAssetRelPath(rawPath: string): string {
  return rawPath
    .trim()
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
}

function createBlobUrl(blob: Blob, fallbackDataUri?: string): string {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    return URL.createObjectURL(blob);
  }
  return fallbackDataUri ?? `blob:preview-${Date.now()}`;
}

function revokeBlobUrl(url: string): void {
  if (url.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function createChatPreviewThemeActions(
  ctx: BrowserPreviewContext,
  tr: PreviewTranslator,
): Pick<ChatPlatform, ChatPreviewThemeKeys> {
  const {
    getActiveThemeId,
    listPreviewThemes,
    previewThemeAssetBases,
    previewThemeManifests,
    previewThemeSources,
    previewUploadedThemeAssets,
    resolvePreviewManifest,
    setActiveThemeId,
  } = ctx;

  return {
    listThemes: () => delay<ChatThemeSummary[]>(listPreviewThemes()),
    async getThemeManifest(id) {
      const manifest = resolvePreviewManifest(id);
      if (!manifest) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      return delay<ChatThemeManifest>(manifest);
    },
    getActiveThemeId: () => delay(getActiveThemeId()),
    async setActiveThemeId(id) {
      if (!previewThemeManifests.has(id)) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      setActiveThemeId(id);
    },
    async uploadTheme(file) {
      const id =
        file.name
          .replace(/\.zip$/i, "")
          .trim()
          .replace(/[^\w-]+/g, "-") || "uploaded-theme";
      const base = resolvePreviewManifest(getActiveThemeId()) ?? sampleChatThemeManifests[DEFAULT_CHAT_THEME_ID];
      const manifest: ChatThemeManifest = {
        ...clone(base),
        id,
        name: { zh_CN: file.name, en: file.name, ja: file.name },
        tokens: {
          ...clone(base.tokens),
          global: {
            ...clone(base.tokens.global ?? {}),
            themeColor: "#2fbf9f",
          },
          send: {
            ...clone(base.tokens.send ?? {}),
            background: "#2fbf9f",
          },
        },
      };
      previewThemeManifests.set(id, manifest);
      previewThemeSources.set(id, "user");
      previewThemeAssetBases.delete(id);
      return delay<ChatThemeSummary>({
        id,
        name: clone(manifest.name),
        author: manifest.author,
        version: manifest.version,
        source: "user",
      });
    },
    async saveTheme(input) {
      const manifest = clone(input.manifest);
      const existingSource = previewThemeSources.get(manifest.id);
      const creating = manifest.id !== input.baseId;
      if (existingSource === "builtin") {
        throw new Error(tr("plat.preview.chat.themeBuiltinEdit"));
      }
      if (creating && previewThemeManifests.has(manifest.id)) {
        throw new Error(tr("plat.preview.chat.themeExists", { id: manifest.id }));
      }
      if (!previewThemeManifests.has(manifest.id) && !previewThemeManifests.has(input.baseId)) {
        throw new Error(tr("plat.preview.chat.themeBaseNotFound", { id: input.baseId }));
      }
      previewThemeManifests.set(manifest.id, manifest);
      previewThemeSources.set(manifest.id, "user");
      if (creating) {
        const assetBaseId = previewThemeAssetBases.get(input.baseId);
        if (assetBaseId) {
          previewThemeAssetBases.set(manifest.id, assetBaseId);
        } else {
          previewThemeAssetBases.delete(manifest.id);
        }
      }
      return delay<ChatThemeSummary>({
        id: manifest.id,
        name: clone(manifest.name),
        author: manifest.author,
        version: manifest.version,
        source: "user",
      });
    },
    async deleteTheme(id) {
      if ((previewThemeSources.get(id) ?? "user") !== "user") {
        throw new Error(tr("plat.preview.chat.themeBuiltinDelete"));
      }
      previewThemeManifests.delete(id);
      previewThemeSources.delete(id);
      previewThemeAssetBases.delete(id);
      const prefix = `${id}/`;
      for (const [key, value] of previewUploadedThemeAssets.entries()) {
        if (key.startsWith(prefix)) {
          revokeBlobUrl(value.blobUrl);
          previewUploadedThemeAssets.delete(key);
        }
      }
      if (getActiveThemeId() === id) {
        setActiveThemeId(DEFAULT_CHAT_THEME_ID);
      }
    },
    async listThemeAssets(id) {
      if (!previewThemeManifests.has(id)) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      const entries = new Map<string, ChatThemeAssetEntry>();
      const baseId = previewThemeAssetBases.get(id) ?? id;
      const basePrefix = `data/chat_ui_themes/${baseId}/`;
      for (const [assetPath, url] of Object.entries(builtinChatThemeAssetUrls)) {
        if (!assetPath.startsWith(basePrefix)) {
          continue;
        }
        const rel = assetPath.slice(basePrefix.length);
        const kind = classifyAssetExtension(rel);
        if (!kind) {
          continue;
        }
        entries.set(rel, { path: rel, url, kind, size: 0 });
      }
      const userPrefix = `${id}/`;
      for (const [key, item] of previewUploadedThemeAssets.entries()) {
        if (key.startsWith(userPrefix)) {
          entries.set(item.entry.path, clone(item.entry));
        }
      }
      const sorted = Array.from(entries.values()).sort((left, right) => left.path.localeCompare(right.path));
      return delay<ChatThemeAssetEntry[]>(sorted);
    },
    async uploadThemeAsset(id, file, targetPath) {
      if (!previewThemeManifests.has(id)) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      if ((previewThemeSources.get(id) ?? "user") === "builtin") {
        throw new Error(tr("plat.preview.chat.themeBuiltinEdit"));
      }
      const fileKind = classifyAssetExtension(file.name);
      if (!fileKind) {
        throw new Error(tr("plat.preview.chat.themeAssetTypeUnsupported", { name: file.name }));
      }
      const cleanedTarget = targetPath ? sanitizeAssetRelPath(targetPath) : "";
      const relPath = cleanedTarget || sanitizeAssetRelPath(`assets/${file.name}`);
      const targetKind = classifyAssetExtension(relPath);
      if (!relPath || targetKind !== fileKind) {
        throw new Error(tr("plat.preview.chat.themeAssetTypeUnsupported", { name: relPath || file.name }));
      }
      const key = `${id}/${relPath}`;
      const existing = previewUploadedThemeAssets.get(key);
      if (existing) {
        revokeBlobUrl(existing.blobUrl);
      }
      const blobUrl = createBlobUrl(file);
      const entry: ChatThemeAssetEntry = {
        path: relPath,
        url: blobUrl,
        kind: fileKind,
        size: file.size,
      };
      previewUploadedThemeAssets.set(key, { entry, blobUrl });
      return delay<ChatThemeAssetEntry>(entry);
    },
    async deleteThemeAsset(id, path) {
      if (!previewThemeManifests.has(id)) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      if ((previewThemeSources.get(id) ?? "user") === "builtin") {
        throw new Error(tr("plat.preview.chat.themeBuiltinEdit"));
      }
      const relPath = sanitizeAssetRelPath(path);
      const key = `${id}/${relPath}`;
      const existing = previewUploadedThemeAssets.get(key);
      if (!existing) {
        throw new Error(tr("plat.preview.chat.themeAssetNotFound", { path }));
      }
      revokeBlobUrl(existing.blobUrl);
      previewUploadedThemeAssets.delete(key);
      return delay(undefined);
    },
    async exportTheme(id) {
      const manifest = previewThemeManifests.get(id);
      if (!manifest) {
        throw new Error(tr("plat.preview.chat.themeNotFound", { id }));
      }
      const jsonText = JSON.stringify(manifest, null, 2);
      const blob = new Blob([jsonText], { type: "application/json" });
      const downloadUrl = createBlobUrl(blob, `data:application/json;charset=utf-8,${encodeURIComponent(jsonText)}`);
      return delay<ChatThemeExportResult>({
        path: `data/export/chat_themes/${id}.json`,
        downloadUrl,
      });
    },
    generateTheme(input) {
      return delay(synthesizePreviewChatTheme(input));
    },
  };
}
