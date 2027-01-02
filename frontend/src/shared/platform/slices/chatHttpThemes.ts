import type {
  ChatThemeAssetEntry,
  ChatThemeExportResult,
  ChatThemeManifest,
  ChatThemeSummary,
  GenerateChatThemeResult,
} from "../../theme/chatTheme";
import type { HttpTransport } from "../httpTransport";
import type { ChatPlatform } from "./chatTypes";

type ChatHttpThemeKeys =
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

export function createChatHttpThemeActions(transport: HttpTransport): Pick<ChatPlatform, ChatHttpThemeKeys> {
  const { bridgeUrl, encodePath, requestJson, uploadFiles } = transport;

  return {
    listThemes: async () => {
      const themes = await requestJson<ChatThemeSummary[]>("/api/chat/themes");
      return themes.map((theme) => ({
        ...theme,
        previewUrl: theme.previewUrl ? bridgeUrl(theme.previewUrl) : undefined,
      }));
    },
    getThemeManifest: (id) => requestJson<ChatThemeManifest>(`/api/chat/themes/${encodePath(id)}`),
    getActiveThemeId: async () => {
      const result = await requestJson<{ id: string }>("/api/chat/themes/active");
      return result.id ?? "";
    },
    setActiveThemeId: async (id) => {
      await requestJson("/api/chat/themes/active", {
        body: JSON.stringify({ id }),
        method: "POST",
      });
    },
    uploadTheme: (file) => uploadFiles<ChatThemeSummary>("/api/chat/themes/upload", [file]),
    saveTheme: (input) =>
      requestJson<ChatThemeSummary>("/api/chat/themes/save", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    deleteTheme: async (id) => {
      await requestJson(`/api/chat/themes/${encodePath(id)}`, { method: "DELETE" });
    },
    listThemeAssets: async (id) => {
      const items = await requestJson<ChatThemeAssetEntry[]>(`/api/chat/themes/${encodePath(id)}/assets`);
      return items.map((item) => ({
        ...item,
        url: item.url ? bridgeUrl(item.url) : item.url,
      }));
    },
    uploadThemeAsset: async (id, file, targetPath) => {
      const query = targetPath ? `?targetPath=${encodeURIComponent(targetPath)}` : "";
      const entry = await uploadFiles<ChatThemeAssetEntry>(`/api/chat/themes/${encodePath(id)}/assets/upload${query}`, [
        file,
      ]);
      return {
        ...entry,
        url: entry.url ? bridgeUrl(entry.url) : entry.url,
      };
    },
    deleteThemeAsset: async (id, path) => {
      await requestJson(`/api/chat/themes/${encodePath(id)}/assets?path=${encodeURIComponent(path)}`, {
        method: "DELETE",
      });
    },
    exportTheme: async (id) => {
      const result = await requestJson<ChatThemeExportResult>(`/api/chat/themes/${encodePath(id)}/export`, {
        body: "{}",
        method: "POST",
      });
      return {
        ...result,
        downloadUrl: result.downloadUrl ? bridgeUrl(result.downloadUrl) : result.downloadUrl,
      };
    },
    generateTheme: (input) =>
      requestJson<GenerateChatThemeResult>("/api/chat/themes/generate", {
        body: JSON.stringify(input),
        method: "POST",
      }),
  };
}
