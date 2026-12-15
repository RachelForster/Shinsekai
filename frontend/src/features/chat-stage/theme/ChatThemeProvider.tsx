// UI 主题热切换 Provider（chat stage）。
//
// 负责：拉取主题列表 + 当前 active → 解析为 CSS 变量/字体/打字机 → 提供给聊天舞台；
// 切换时无重载应用并持久化。

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  deleteChatTheme,
  deleteChatThemeAsset,
  exportChatTheme,
  getChatTheme,
  getActiveChatThemeId,
  getChatThemeManifest,
  listChatThemeAssets,
  listChatThemes,
  saveChatTheme,
  setActiveChatTheme,
  uploadChatTheme,
  uploadChatThemeAsset,
} from "../../../entities/chat/repository";
import { getPlatform, onPlatformModeChange } from "../../../shared/platform/platform";
import { isRemotePcActive } from "../../../shared/platform/runtimeTarget";
import { parseChatChromeTheme } from "../../../shared/theme/chatChromeTheme";
import type { ChatThemePayload } from "../../../shared/theme/chatChromeTheme";
import { DEFAULT_CHAT_THEME_ID, DEFAULT_TYPEWRITER_CPS, resolveChatTheme } from "../../../shared/theme/chatTheme";
import type {
  ChatStageStyle,
  ChatThemeAssetEntry,
  ChatThemeExportResult,
  ChatThemeManifest,
  ChatThemeSummary,
  ResolvedChatTheme,
  SaveChatThemeInput,
} from "../../../shared/theme/chatTheme";
import { resetPersistedChatStageRuntimeThemeAppearance } from "../runtimeConfig";
import {
  cacheRemoteThemeManifest,
  currentThemeSource,
  forgetCachedRemoteTheme,
  isSameThemeSource,
  isValidThemeManifest,
  readCachedRemoteThemeManifest,
} from "./remoteThemeCache";
import { useControlArtwork } from "./useControlArtwork";

export interface ChatThemeContextValue {
  /** 可选主题列表（含内置 + 用户 mod）。 */
  themes: ChatThemeSummary[];
  /** 当前激活的主题 id。 */
  activeId: string | null;
  /** 解析后的样式 / 字体 / 打字机参数，直接喂给 chat stage。 */
  resolved: ResolvedChatTheme | null;
  /** 仅 style 部分的便捷别名（写到 stage 根元素 style）。 */
  style: ChatStageStyle;
  loading: boolean;
  /** 热切换到指定主题（无重载）。 */
  switchTheme: (id: string) => Promise<void>;
  /** 重新扫描主题目录（拾取新装的 mod）。 */
  refresh: () => Promise<void>;
  /** 上传 .zip 安装一个主题，安装后刷新列表并返回其概要。 */
  uploadTheme: (file: File) => Promise<ChatThemeSummary>;
  /** 创建或保存用户主题，并刷新主题列表。 */
  saveTheme: (input: SaveChatThemeInput) => Promise<ChatThemeSummary>;
  /** 删除一个用户主题，删除后刷新列表。 */
  removeTheme: (id: string) => Promise<void>;
  /** 列出主题目录内可用静态素材。 */
  listThemeAssets: (id: string) => Promise<ChatThemeAssetEntry[]>;
  /** 上传静态素材到用户主题目录。 */
  uploadThemeAsset: (id: string, file: File, targetPath?: string) => Promise<ChatThemeAssetEntry>;
  /** 删除用户主题目录内的静态素材。 */
  deleteThemeAsset: (id: string, path: string) => Promise<void>;
  /** 打包并导出主题归档。 */
  exportTheme: (id: string) => Promise<ChatThemeExportResult>;
}

const ChatThemeContext = createContext<ChatThemeContextValue | null>(null);

function assetUrl(rel: string): string {
  return getPlatform().files.fileUrl(rel);
}

export function chatThemeAssetUrl(themeId: string, rel: string): string {
  const normalizedThemeId = themeId.trim();
  const normalizedRel = rel.replace(/^\.?\//, "").replace(/^\/+/, "");
  return assetUrl(`data/chat_ui_themes/${normalizedThemeId}/${normalizedRel}`);
}

export function ChatThemeProvider({ children }: { children: ReactNode }) {
  const [themes, setThemes] = useState<ChatThemeSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [manifest, setManifest] = useState<ChatThemeManifest | null>(null);
  const [legacyTheme, setLegacyTheme] = useState<ChatThemePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [platformEpoch, setPlatformEpoch] = useState(0);
  // Bumped on every bridge switch so a list fetched from the previous bridge cannot overwrite the current one.
  const platformGenerationRef = useRef(0);

  const refresh = useCallback(async () => {
    const generation = platformGenerationRef.current;
    const list = await listChatThemes();
    if (generation === platformGenerationRef.current) {
      setThemes(list);
    }
  }, []);

  const applyManifest = useCallback((next: ChatThemeManifest | null) => {
    setManifest(next);
  }, []);

  const syncThemeFromActivePlatform = useCallback(
    async (isMounted: () => boolean) => {
      const source = currentThemeSource();
      const applyCachedRemoteTheme = () => {
        const cached = readCachedRemoteThemeManifest(source);
        if (cached) {
          setActiveId(cached.id);
          applyManifest(cached);
        }
        return cached;
      };
      try {
        const [persistedId, legacyPayload] = await Promise.all([
          getActiveChatThemeId().catch(() => ""),
          getChatTheme().catch(() => null),
          refresh().then(
            () => undefined,
            () => undefined,
          ),
        ]);
        if (!isMounted()) {
          return;
        }
        const themeId = persistedId || DEFAULT_CHAT_THEME_ID;
        const fetchedManifest = await getChatThemeManifest(themeId).catch(() =>
          themeId === DEFAULT_CHAT_THEME_ID ? null : getChatThemeManifest(DEFAULT_CHAT_THEME_ID).catch(() => null),
        );
        if (!isMounted()) {
          return;
        }
        const nextManifest: ChatThemeManifest | null = isValidThemeManifest(fetchedManifest) ? fetchedManifest : null;
        // Only a live remote bridge that is still the active one may define (and cache) the PC's theme.
        // While the PC is unreachable, reads fall through to the embedded local bridge, whose default
        // theme must neither replace the PC's look nor be cached as it.
        const confirmedRemote = source.kind === "remote" && isSameThemeSource(source);
        if (source.kind !== "local" && (!confirmedRemote || !nextManifest)) {
          applyCachedRemoteTheme();
          return;
        }
        if (nextManifest && confirmedRemote) {
          cacheRemoteThemeManifest(source, nextManifest);
        }
        setLegacyTheme(legacyPayload);
        setActiveId(nextManifest?.id ?? null);
        applyManifest(nextManifest);
      } catch {
        if (isMounted()) {
          applyCachedRemoteTheme();
        }
      } finally {
        if (isMounted()) {
          setLoading(false);
        }
      }
    },
    [applyManifest, refresh],
  );

  const switchTheme = useCallback(
    async (id: string) => {
      const source = currentThemeSource();
      const next = await getChatThemeManifest(id);
      await setActiveChatTheme(id);
      if (isSameThemeSource(source)) {
        cacheRemoteThemeManifest(source, next);
      }
      resetPersistedChatStageRuntimeThemeAppearance(next.tokens.global?.themeColor);
      setActiveId(id);
      applyManifest(next);
    },
    [applyManifest],
  );

  const uploadTheme = useCallback(
    async (file: File) => {
      const summary = await uploadChatTheme(file);
      await refresh();
      return summary;
    },
    [refresh],
  );

  const saveTheme = useCallback(
    async (input: SaveChatThemeInput) => {
      const summary = await saveChatTheme(input);
      await refresh();
      return summary;
    },
    [refresh],
  );

  const removeTheme = useCallback(
    async (id: string) => {
      await deleteChatTheme(id);
      forgetCachedRemoteTheme(id);
      if (activeId === id) {
        setActiveId(null);
        applyManifest(null);
      }
      await refresh();
    },
    [activeId, applyManifest, refresh],
  );

  const listThemeAssets = useCallback((id: string) => listChatThemeAssets(id), []);

  const uploadThemeAsset = useCallback(
    async (id: string, file: File, targetPath?: string) => {
      const entry = await uploadChatThemeAsset(id, file, targetPath);
      if (entry.path.startsWith("preview.")) {
        await refresh();
      }
      return entry;
    },
    [refresh],
  );

  const removeThemeAsset = useCallback((id: string, path: string) => deleteChatThemeAsset(id, path), []);

  const exportThemePackage = useCallback((id: string) => exportChatTheme(id), []);

  useEffect(() => {
    let mounted = true;
    const isMounted = () => mounted;
    void syncThemeFromActivePlatform(isMounted);
    return () => {
      mounted = false;
    };
  }, [platformEpoch, syncThemeFromActivePlatform]);

  // Re-sync the custom theme when the active bridge changes (P2P connect / endpoint switch reset the platform)
  // and when a remote-PC session returns to the foreground.
  useEffect(() => {
    const bumpEpoch = () => {
      platformGenerationRef.current += 1;
      setPlatformEpoch((prev) => prev + 1);
    };
    const unsubPlatform = onPlatformModeChange(bumpEpoch);

    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible" && isRemotePcActive()) {
        bumpEpoch();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      unsubPlatform();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, []);

  const baseResolved = useMemo(() => {
    const fallbackStyle = parseChatChromeTheme(legacyTheme);
    if (!manifest) {
      return {
        fontFaces: "",
        style: fallbackStyle,
        typewriter: { cps: DEFAULT_TYPEWRITER_CPS },
      } satisfies ResolvedChatTheme;
    }
    // Reference platformEpoch so asset URLs re-resolve against the active P2P/local bridge after mode switches.
    void platformEpoch;
    const next = resolveChatTheme(manifest, (rel) => chatThemeAssetUrl(manifest.id, rel));
    // Never let a legacy theme payload's themeColor bleed into a manifest theme that omits global.themeColor.
    const { "--chat-theme-color": _legacyThemeColor, ...legacyFallbackStyle } = fallbackStyle;
    return {
      ...next,
      style: { ...legacyFallbackStyle, ...next.style },
    } satisfies ResolvedChatTheme;
  }, [legacyTheme, manifest, platformEpoch]);
  const resolved = useControlArtwork(baseResolved);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    const entries = Object.entries(resolved.style).filter(
      (entry): entry is [`--${string}`, string] => entry[0].startsWith("--") && typeof entry[1] === "string",
    );
    for (const [name, value] of entries) {
      root.style.setProperty(name, value);
    }
    return () => {
      for (const [name] of entries) {
        root.style.removeProperty(name);
      }
    };
  }, [resolved]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const styleId = "shinsekai-chat-theme-fonts";
    let node = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!resolved.fontFaces.trim()) {
      node?.remove();
      return;
    }
    if (!node) {
      node = document.createElement("style");
      node.id = styleId;
      document.head.appendChild(node);
    }
    node.textContent = resolved.fontFaces;
    return () => {
      node?.remove();
    };
  }, [resolved]);

  const value = useMemo<ChatThemeContextValue>(
    () => ({
      themes,
      activeId,
      resolved,
      style: resolved.style,
      loading,
      switchTheme,
      refresh,
      uploadTheme,
      saveTheme,
      removeTheme,
      listThemeAssets,
      uploadThemeAsset,
      deleteThemeAsset: removeThemeAsset,
      exportTheme: exportThemePackage,
    }),
    [
      themes,
      activeId,
      resolved,
      loading,
      switchTheme,
      refresh,
      uploadTheme,
      saveTheme,
      removeTheme,
      listThemeAssets,
      uploadThemeAsset,
      removeThemeAsset,
      exportThemePackage,
    ],
  );

  return <ChatThemeContext.Provider value={value}>{children}</ChatThemeContext.Provider>;
}

export function useOptionalChatTheme(): ChatThemeContextValue | null {
  return useContext(ChatThemeContext);
}

export function useChatTheme(): ChatThemeContextValue {
  const ctx = useOptionalChatTheme();
  if (!ctx) {
    throw new Error("useChatTheme must be used within a ChatThemeProvider");
  }
  return ctx;
}
