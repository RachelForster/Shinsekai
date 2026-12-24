import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { chatThemeQueryKey, getChatThemeManifest } from "../../../entities/chat/repository";
import { configQueryKey } from "../../../entities/config/repository";
import type { AppConfig } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import {
  chatThemeDisplayName,
  type ChatThemeAssetEntry,
  type ChatThemeFontFace,
  type ChatThemeManifest,
  type ChatThemeSummary,
  type ChatThemeTokens,
} from "../../../shared/theme/chatTheme";
import { useToast } from "../../../shared/ui";
import { chatThemeAssetUrl, useOptionalChatTheme } from "./ChatThemeProvider";
import type { StudioSectionId } from "./ChatThemePreview";
import type { PendingThemeAsset } from "./customizer/AssetFields";
import type { EditableThemeBlock } from "./customizer/EditorSectionsGeneral";
import {
  THEME_ID_PATTERN,
  buildEditableManifestDraft,
  clearTokenGroupFields,
  cloneManifest,
  computeModifiedSections,
  createPreviewBlobUrl,
  inferAssetKind,
  normalizeRelAssetPath,
  patchTokenGroup,
  restoreSectionFromOriginal,
  revokePendingAssetMap,
  revokePreviewBlobUrl,
  sanitizeManifestForSave,
  triggerFileDownload,
} from "./customizer/themeDraftUtils";

export type { EditableThemeBlock } from "./customizer/EditorSectionsGeneral";

const EMPTY_THEMES: ChatThemeSummary[] = [];
const MAX_HISTORY_STEPS = 40;

export function useChatThemeCustomizer(initialThemeParam?: string) {
  const queryClient = useQueryClient();
  const { language, t } = useI18n();
  const { showToast } = useToast();
  const theme = useOptionalChatTheme();
  const [sourceId, setSourceIdState] = useState("");
  const [assetThemeId, setAssetThemeId] = useState("");
  const [draft, setDraft] = useState<ChatThemeManifest | null>(null);
  const [original, setOriginal] = useState<ChatThemeManifest | null>(null);
  const [undoStack, setUndoStack] = useState<ChatThemeManifest[]>([]);
  const [redoStack, setRedoStack] = useState<ChatThemeManifest[]>([]);
  const [existingAssets, setExistingAssets] = useState<ChatThemeAssetEntry[]>([]);
  const [pendingAssets, setPendingAssets] = useState<Map<string, PendingThemeAsset>>(() => new Map());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loadError, setLoadError] = useState("");
  const loadRequestId = useRef(0);
  const assetRequestId = useRef(0);
  const pendingRef = useRef(pendingAssets);
  pendingRef.current = pendingAssets;

  const clearPendingAssets = useCallback(() => {
    setPendingAssets((prev) => {
      revokePendingAssetMap(prev);
      return new Map();
    });
  }, []);

  useEffect(() => {
    return () => revokePendingAssetMap(pendingRef.current);
  }, []);

  const themes = theme?.themes ?? EMPTY_THEMES;
  const source = themes.find((item) => item.id === sourceId);
  const isNewTheme = source?.source === "builtin";
  const sourceReady = Boolean(sourceId && assetThemeId === sourceId && draft && original && !loading);
  const dirty = Boolean(
    sourceReady && draft && original && (JSON.stringify(draft) !== JSON.stringify(original) || pendingAssets.size > 0),
  );
  const idError = draft && !THEME_ID_PATTERN.test(draft.id) ? t("chat.theme.customizer.idError") : "";
  const nameError =
    draft && !Object.values(draft.name).some((value) => value.trim()) ? t("chat.theme.customizer.nameError") : "";
  const duplicateId = Boolean(isNewTheme && draft && themes.some((item) => item.id === draft.id));
  const invalid = Boolean(idError || nameError || duplicateId);
  const themeCatalogKey = themes.map((item) => `${item.id}:${item.source}:${JSON.stringify(item.name)}`).join("|");

  const modifiedSections = useMemo<Set<StudioSectionId>>(
    () => computeModifiedSections(draft, original),
    [draft, original],
  );

  const loadThemeAssets = useCallback(
    async (id: string) => {
      if (!id || !theme?.listThemeAssets) {
        setExistingAssets([]);
        return;
      }
      const reqId = assetRequestId.current + 1;
      assetRequestId.current = reqId;
      try {
        const list = await theme.listThemeAssets(id);
        if (reqId === assetRequestId.current) {
          setExistingAssets(list);
        }
      } catch {
        if (reqId === assetRequestId.current) {
          setExistingAssets([]);
        }
      }
    },
    [theme],
  );

  const loadTheme = useCallback(
    async (id: string, requestId: number) => {
      if (!id || requestId !== loadRequestId.current) {
        return;
      }
      setLoading(true);
      setLoadError("");
      setAssetThemeId("");
      setDraft(null);
      setOriginal(null);
      setUndoStack([]);
      setRedoStack([]);
      clearPendingAssets();
      try {
        const manifest = await getChatThemeManifest(id);
        if (requestId !== loadRequestId.current) {
          return;
        }
        const summary = themes.find((item) => item.id === id);
        const isBuiltin = summary?.source === "builtin";
        const next = buildEditableManifestDraft(manifest, {
          customName:
            isBuiltin && summary
              ? t("chat.theme.customizer.customName", { name: chatThemeDisplayName(summary, language) })
              : undefined,
          existingIds: new Set(themes.map((item) => item.id)),
          isBuiltin,
          language,
        });
        setAssetThemeId(id);
        setDraft(next);
        setOriginal(cloneManifest(next));
        void loadThemeAssets(id);
      } catch (error) {
        if (requestId === loadRequestId.current) {
          setLoadError(error instanceof Error ? error.message : t("chat.theme.customizer.loadError"));
        }
      } finally {
        if (requestId === loadRequestId.current) {
          setLoading(false);
        }
      }
    },
    // The key keeps equal catalog refetches from resetting unsaved edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clearPendingAssets, language, loadThemeAssets, t, themeCatalogKey],
  );

  const selectSourceId = useCallback(
    (id: string) => {
      loadRequestId.current += 1;
      setSourceIdState(id);
      setAssetThemeId("");
      setDraft(null);
      setOriginal(null);
      setUndoStack([]);
      setRedoStack([]);
      clearPendingAssets();
      setLoadError("");
      setLoading(Boolean(id));
    },
    [clearPendingAssets],
  );

  useEffect(() => {
    if (!theme || theme.loading || sourceId || !themes.length) {
      return;
    }
    const initial =
      (initialThemeParam && themes.find((item) => item.id === initialThemeParam)?.id) ||
      themes.find((item) => item.id === theme.activeId)?.id ||
      themes[0]?.id ||
      "";
    selectSourceId(initial);
  }, [initialThemeParam, selectSourceId, sourceId, theme, themes]);

  useEffect(() => {
    if (sourceId) {
      const requestId = loadRequestId.current + 1;
      loadRequestId.current = requestId;
      void loadTheme(sourceId, requestId);
    }
  }, [loadTheme, sourceId]);

  const commitDraftUpdate = useCallback((updater: (current: ChatThemeManifest) => ChatThemeManifest) => {
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const next = updater(current);
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return current;
      }
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY_STEPS - 1)), cloneManifest(current)]);
      setRedoStack([]);
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setUndoStack((prev) => {
      if (!prev.length || !draft) {
        return prev;
      }
      const target = prev[prev.length - 1];
      setRedoStack((redo) => [...redo.slice(-(MAX_HISTORY_STEPS - 1)), cloneManifest(draft)]);
      setDraft(target);
      return prev.slice(0, -1);
    });
  }, [draft]);

  const redo = useCallback(() => {
    setRedoStack((prev) => {
      if (!prev.length || !draft) {
        return prev;
      }
      const target = prev[prev.length - 1];
      setUndoStack((undoPrev) => [...undoPrev.slice(-(MAX_HISTORY_STEPS - 1)), cloneManifest(draft)]);
      setDraft(target);
      return prev.slice(0, -1);
    });
  }, [draft]);

  const patchManifest = useCallback(
    (patch: Partial<ChatThemeManifest>) => commitDraftUpdate((current) => ({ ...current, ...patch })),
    [commitDraftUpdate],
  );

  const patchBlock = useCallback(
    (block: EditableThemeBlock, patch: Record<string, unknown>) =>
      commitDraftUpdate((current) => patchTokenGroup(current, block, patch)),
    [commitDraftUpdate],
  );

  const clearBlockFields = useCallback(
    (block: EditableThemeBlock, fields: string[]) =>
      commitDraftUpdate((current) => clearTokenGroupFields(current, block, fields)),
    [commitDraftUpdate],
  );

  const patchGlobal = useCallback(
    (patch: NonNullable<ChatThemeTokens["global"]>) =>
      commitDraftUpdate((current) => patchTokenGroup(current, "global", patch)),
    [commitDraftUpdate],
  );

  const clearGlobalFields = useCallback(
    (fields: string[]) => commitDraftUpdate((current) => clearTokenGroupFields(current, "global", fields)),
    [commitDraftUpdate],
  );

  const patchFonts = useCallback(
    (fonts: ChatThemeFontFace[]) =>
      commitDraftUpdate((current) => {
        const nextTokens = { ...current.tokens };
        if (fonts.length) {
          nextTokens.fonts = fonts;
        } else {
          delete nextTokens.fonts;
        }
        return { ...current, tokens: nextTokens };
      }),
    [commitDraftUpdate],
  );

  const patchTypewriter = useCallback(
    (patch: NonNullable<ChatThemeTokens["typewriter"]>) =>
      commitDraftUpdate((current) => patchTokenGroup(current, "typewriter", patch)),
    [commitDraftUpdate],
  );

  const clearTypewriterFields = useCallback(
    (fields: string[]) => commitDraftUpdate((current) => clearTokenGroupFields(current, "typewriter", fields)),
    [commitDraftUpdate],
  );

  const resetSection = useCallback(
    (section: StudioSectionId) => {
      if (!original) {
        return;
      }
      commitDraftUpdate((current) => restoreSectionFromOriginal(current, original, section));
    },
    [commitDraftUpdate, original],
  );

  const importManifest = useCallback(
    (next: ChatThemeManifest) => {
      commitDraftUpdate(() => cloneManifest(next));
    },
    [commitDraftUpdate],
  );

  const stageUploadAsset = useCallback((file: File, targetPath?: string): string => {
    const relPath = normalizeRelAssetPath(targetPath ?? "", file.name);
    const kind = inferAssetKind(relPath);
    const blobUrl = createPreviewBlobUrl(file);
    setPendingAssets((prev) => {
      const next = new Map(prev);
      const old = next.get(relPath);
      if (old) {
        revokePreviewBlobUrl(old.blobUrl);
      }
      next.set(relPath, { blobUrl, file, kind, relPath });
      return next;
    });
    return relPath;
  }, []);

  const resolvePreviewAssetUrl = useCallback(
    (relPath: string): string => {
      const normalized = relPath.replace(/^\.?\//, "").replace(/^\/+/, "");
      const staged = pendingAssets.get(normalized);
      if (staged?.blobUrl) {
        return staged.blobUrl;
      }
      return chatThemeAssetUrl(assetThemeId, normalized);
    },
    [assetThemeId, pendingAssets],
  );

  const reset = useCallback(() => {
    if (sourceReady && original) {
      setDraft(cloneManifest(original));
      setUndoStack([]);
      setRedoStack([]);
      clearPendingAssets();
    }
  }, [clearPendingAssets, original, sourceReady]);

  const save = useCallback(async () => {
    if (!theme || !draft || invalid || !sourceReady) {
      return;
    }
    setSaving(true);
    try {
      const cleanedDraft = sanitizeManifestForSave(draft);
      const summary = await theme.saveTheme({ baseId: assetThemeId, manifest: cleanedDraft });

      const pendingList = Array.from(pendingRef.current.values());
      const assetErrors: string[] = [];
      if (pendingList.length && theme.uploadThemeAsset) {
        for (const item of pendingList) {
          try {
            await theme.uploadThemeAsset(summary.id, item.file, item.relPath);
          } catch (error) {
            assetErrors.push(error instanceof Error ? error.message : String(error));
          }
        }
      }
      clearPendingAssets();

      await theme.switchTheme(summary.id);
      queryClient.setQueryData<AppConfig>(configQueryKey, (current) =>
        current
          ? {
              ...current,
              system_config: { ...current.system_config, chat_ui_theme_id: summary.id },
            }
          : current,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: configQueryKey }),
        queryClient.invalidateQueries({ queryKey: chatThemeQueryKey }),
      ]);
      setSourceIdState(summary.id);
      setAssetThemeId(summary.id);
      setDraft(cloneManifest(cleanedDraft));
      setOriginal(cloneManifest(cleanedDraft));
      setUndoStack([]);
      setRedoStack([]);
      void loadThemeAssets(summary.id);

      if (assetErrors.length) {
        showToast({
          kind: "info",
          message: t("chat.theme.customizer.savePendingWarn", { error: assetErrors[0] }),
          title: chatThemeDisplayName(summary, language),
        });
      } else {
        showToast({
          kind: "success",
          message: chatThemeDisplayName(summary, language),
          title: t("chat.theme.customizer.saved"),
        });
      }
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("chat.theme.customizer.saveError"),
        title: t("common.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  }, [
    assetThemeId,
    clearPendingAssets,
    draft,
    invalid,
    language,
    loadThemeAssets,
    queryClient,
    showToast,
    sourceReady,
    t,
    theme,
  ]);

  const exportZip = useCallback(async () => {
    if (!theme?.exportTheme || !assetThemeId || isNewTheme || exporting) {
      return;
    }
    setExporting(true);
    try {
      const result = await theme.exportTheme(assetThemeId);
      triggerFileDownload(result.downloadUrl, `${assetThemeId}.zip`);
      showToast({
        kind: "success",
        message: result.path,
        title: t("chat.theme.customizer.exportSuccess"),
      });
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("chat.theme.customizer.exportError"),
        title: t("common.operationFailed"),
      });
    } finally {
      setExporting(false);
    }
  }, [assetThemeId, exporting, isNewTheme, showToast, t, theme]);

  return {
    assetThemeId,
    canRedo: redoStack.length > 0,
    canUndo: undoStack.length > 0,
    clearBlockFields,
    clearGlobalFields,
    clearTypewriterFields,
    dirty,
    draft,
    duplicateId,
    existingAssets,
    exportZip,
    exporting,
    idError,
    importManifest,
    invalid,
    isNewTheme,
    loadError,
    loading,
    modifiedSections,
    nameError,
    patchBlock,
    patchFonts,
    patchGlobal,
    patchManifest,
    patchTypewriter,
    pendingAssets,
    redo,
    reset,
    resetSection,
    resolvePreviewAssetUrl,
    save,
    saving,
    setSourceId: selectSourceId,
    sourceId,
    sourceReady,
    stageUploadAsset,
    themes,
    undo,
  };
}
