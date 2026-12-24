import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useI18n, type FrontendLanguage } from "../../../shared/i18n";
import { getCharacterDisplayName, isSelfPersonaCharacter } from "../../../shared/playerCharacterOptions";
import { resolvePlatformHttpUrl } from "../../../shared/platform/platform";
import type { PluginSessionBehaviorContribution } from "../../../shared/platform/types";
import { normalizeThemeColor } from "../../../shared/theme/appTheme";
import type { CharacterConfigCommit } from "../CharacterConfigDialog";
import { characterOutfitGroups, type SetupDraftPatch, type TemplateEditorContext } from "../templateContext";
import type { UserPromptCommit } from "../UserPromptPresetsDialog";

interface HostThemeSnapshot {
  accent: string;
  colorScheme: "dark" | "light";
  density: "compact" | "normal";
}

function readHostTheme(element: HTMLElement | null): HostThemeSnapshot {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  const computedAccent =
    root && typeof getComputedStyle === "function" ? getComputedStyle(root).getPropertyValue("--theme-accent") : "";
  const inlineAccent = root?.style.getPropertyValue("--theme-accent") ?? "";
  const accent = normalizeThemeColor(inlineAccent || computedAccent);

  const darkPreferred =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false;
  const attrScheme = root?.getAttribute("data-color-scheme")?.trim().toLowerCase() ?? "";
  const rawScheme =
    root && typeof getComputedStyle === "function" ? getComputedStyle(root).colorScheme.trim().toLowerCase() : "";
  const resolvedScheme = attrScheme === "dark" || attrScheme === "light" ? attrScheme : rawScheme;
  const colorScheme: "dark" | "light" =
    resolvedScheme === "dark" || resolvedScheme === "light" ? resolvedScheme : darkPreferred ? "dark" : "light";

  const densitySource =
    element?.closest?.("[data-density]") ??
    (typeof document !== "undefined" ? document.querySelector("[data-density]") : null) ??
    root;
  const density: "compact" | "normal" =
    densitySource?.getAttribute("data-density") === "compact" ? "compact" : "normal";

  return { accent, colorScheme, density };
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => String(item ?? "").trim()).filter(Boolean);
}

export function sanitizeSetupDraftPatch(raw: unknown): SetupDraftPatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const patch: SetupDraftPatch = {};
  if (typeof input.templateId === "string") patch.templateId = input.templateId.trim();
  const selectedChars = asStringArray(input.selectedCharacters);
  if (selectedChars) patch.selectedCharacters = selectedChars;
  const primaryChars = asStringArray(input.primaryCharacters);
  if (primaryChars) patch.primaryCharacters = primaryChars;
  if (input.characterPromptMode === "full" || input.characterPromptMode === "compact") {
    patch.characterPromptMode = input.characterPromptMode;
  }
  if (typeof input.playerCharacter === "string") patch.playerCharacter = input.playerCharacter.trim();
  if (typeof input.outputFormat === "string" && input.outputFormat.trim())
    patch.outputFormat = input.outputFormat.trim();
  if (input.mediaSelectionMode === "indexed" || input.mediaSelectionMode === "semantic") {
    patch.mediaSelectionMode = input.mediaSelectionMode;
  }
  if (input.memoryMode === "isolated" || input.memoryMode === "shared" || input.memoryMode === "inherit_readonly") {
    patch.memoryMode = input.memoryMode;
  }
  if (typeof input.background === "string") patch.background = input.background;
  if (typeof input.useCg === "boolean") patch.useCg = input.useCg;
  if (typeof input.showInitialSprite === "boolean") patch.showInitialSprite = input.showInitialSprite;
  if (typeof input.autoOutfitSwitch === "boolean") patch.autoOutfitSwitch = input.autoOutfitSwitch;
  if (typeof input.voiceLanguage === "string" && input.voiceLanguage.trim()) {
    patch.voiceLanguage = input.voiceLanguage.trim();
  }
  if (typeof input.baseScenario === "string") patch.baseScenario = input.baseScenario;
  if (typeof input.systemPrompt === "string") patch.systemPrompt = input.systemPrompt;
  const presetIds = asStringArray(input.selectedPresetIds);
  if (presetIds) patch.selectedPresetIds = presetIds;
  if (input.behaviorConfig && typeof input.behaviorConfig === "object" && !Array.isArray(input.behaviorConfig)) {
    patch.behaviorConfig = { ...(input.behaviorConfig as Record<string, unknown>) };
  }
  return patch;
}

function buildIframeUrl(
  baseResolvedUrl: string,
  options: {
    behaviorId: string;
    conversationId?: string;
    language: FrontendLanguage;
    theme: HostThemeSnapshot;
  },
): { src: string; targetOrigin: string } {
  const originBase = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1";
  const parsed = new URL(baseResolvedUrl, originBase);
  parsed.searchParams.set("themeAccent", options.theme.accent);
  parsed.searchParams.set("colorScheme", options.theme.colorScheme);
  parsed.searchParams.set("density", options.theme.density);
  parsed.searchParams.set("lang", options.language);
  parsed.searchParams.set("surface", "page");
  parsed.searchParams.set("page", "template");
  parsed.searchParams.set("entityType", "template");
  parsed.searchParams.set("behaviorId", options.behaviorId);
  if (options.conversationId) {
    parsed.searchParams.set("conversationId", options.conversationId);
  }
  const isAbsolute = /^https?:\/\//i.test(baseResolvedUrl);
  const src = isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return { src, targetOrigin: parsed.origin };
}

export function usePluginSetupBridge(options: {
  behavior: PluginSessionBehaviorContribution;
  conversationTitle?: string;
  ctx: TemplateEditorContext;
  frontendUrl: string;
}) {
  const { behavior, conversationTitle = "", ctx, frontendUrl } = options;
  const { language } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [themeSnapshot, setThemeSnapshot] = useState<HostThemeSnapshot>(() => readHostTheme(null));
  const pendingPickerRef = useRef<{ kind: "characters" | "presets"; requestId: string } | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const baseResolvedUrl = frontendUrl ? resolvePlatformHttpUrl(frontendUrl) : "";
  const frameSeedRef = useRef<{ key: string; src: string; targetOrigin: string } | null>(null);
  const frameKey = `${baseResolvedUrl}\0${behavior.behaviorId}`;
  if (!frameSeedRef.current || frameSeedRef.current.key !== frameKey) {
    frameSeedRef.current = baseResolvedUrl
      ? {
          key: frameKey,
          ...buildIframeUrl(baseResolvedUrl, {
            behaviorId: behavior.behaviorId,
            conversationId: ctx.conversationId,
            language,
            theme: themeSnapshot,
          }),
        }
      : { key: frameKey, src: "", targetOrigin: "" };
  }
  const { src, targetOrigin } = frameSeedRef.current;

  const catalogPayload = useMemo(
    () => ({
      backgrounds: ctx.backgroundOptions,
      behavior: {
        behaviorId: behavior.behaviorId,
        defaultConfig: behavior.defaultConfig,
        description: behavior.description,
        name: behavior.name,
        pluginId: behavior.pluginId,
      },
      characters: ctx.characters.map((ch) => ({
        brief: ch.character_brief ?? "",
        color: ch.color ?? "",
        description: ch.character_setting ?? "",
        displayName: getCharacterDisplayName(ch),
        hasVoice: Boolean(ch.gpt_model_path),
        id: ch.id ?? ch.name,
        isSelf: isSelfPersonaCharacter(ch),
        name: ch.name,
        spriteGroups: characterOutfitGroups(ch),
        tags: ch.emotion_tags ?? "",
      })),
      constraints: ctx.setup.characterConstraints,
      conversationId: ctx.conversationId ?? "",
      conversationTitle,
      dialogFormats: ctx.dialogFormats,
      effects: ctx.effects.map((item) => ({ color: item.color ?? "", name: item.name })),
      presets: ctx.presetsLibrary,
      templates: ctx.templates.map((tpl) => ({
        baseScenario: tpl.baseScenario ?? tpl.scenario ?? "",
        id: tpl.id,
        mediaSelectionMode: tpl.mediaSelectionMode ?? "indexed",
        name: tpl.name,
        outputFormat: tpl.outputFormat ?? "json_v1",
        scenario: tpl.scenario ?? "",
        selectedPresetIds: tpl.selectedPresetIds ?? [],
        system: tpl.system ?? "",
      })),
    }),
    [
      behavior,
      conversationTitle,
      ctx.backgroundOptions,
      ctx.characters,
      ctx.conversationId,
      ctx.dialogFormats,
      ctx.effects,
      ctx.presetsLibrary,
      ctx.setup.characterConstraints,
      ctx.templates,
    ],
  );

  const draftPayload = useMemo(
    () => ({
      autoOutfitSwitch: ctx.autoOutfitSwitch,
      background: ctx.selectedBackground,
      baseScenario: ctx.baseScenario,
      behaviorConfig: ctx.behaviorConfig,
      characterPromptMode: ctx.characterPromptMode ?? "full",
      mediaSelectionMode: ctx.mediaSelectionMode,
      memoryMode: ctx.memoryMode,
      outputFormat: ctx.outputFormat,
      playerCharacter: ctx.effectivePlayerCharacter,
      primaryCharacters: ctx.primaryCharacters,
      selectedCharacters: ctx.selectedCharacters,
      selectedPresetIds: ctx.resolvedSelectedPresets.map((item) => item.id),
      sessionRestored: ctx.sessionRestored,
      showInitialSprite: ctx.showInitialSprite,
      systemPrompt: ctx.draft.system ?? "",
      templateId: ctx.templateSelectValue || ctx.draft.id || "",
      templateName: ctx.draft.name,
      useCg: ctx.useCg,
      voiceLanguage: ctx.voiceLanguage,
    }),
    [
      ctx.autoOutfitSwitch,
      ctx.baseScenario,
      ctx.behaviorConfig,
      ctx.characterPromptMode,
      ctx.draft.id,
      ctx.draft.name,
      ctx.draft.system,
      ctx.effectivePlayerCharacter,
      ctx.mediaSelectionMode,
      ctx.memoryMode,
      ctx.outputFormat,
      ctx.primaryCharacters,
      ctx.resolvedSelectedPresets,
      ctx.selectedBackground,
      ctx.selectedCharacters,
      ctx.sessionRestored,
      ctx.showInitialSprite,
      ctx.templateSelectValue,
      ctx.useCg,
      ctx.voiceLanguage,
    ],
  );

  const postToFrame = useCallback(
    (payload: Record<string, unknown>) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || !targetOrigin || targetOrigin === "null") {
        return;
      }
      frameWindow.postMessage(payload, targetOrigin);
    },
    [targetOrigin],
  );

  const sendResponse = useCallback(
    (requestId: string, result?: unknown, error?: string) => {
      postToFrame({
        __shinsekai: "plugin-setup",
        requestId,
        type: "setup.response",
        ...(error ? { error } : { result }),
      });
    },
    [postToFrame],
  );

  const pushAll = useCallback(() => {
    postToFrame({ __shinsekai: "plugin-host", theme: themeSnapshot, type: "theme.change" });
    postToFrame({ __shinsekai: "plugin-host", language, type: "locale.change" });
    postToFrame({
      __shinsekai: "plugin-host",
      context: {
        behaviorId: behavior.behaviorId,
        entityId: ctxRef.current.conversationId ?? "",
        entityType: "template",
        page: "template",
        surface: "page",
      },
      type: "context.change",
    });
    postToFrame({ __shinsekai: "plugin-setup", catalog: catalogPayload, type: "setup.catalog" });
    postToFrame({ __shinsekai: "plugin-setup", draft: draftPayload, type: "setup.draft" });
  }, [behavior.behaviorId, catalogPayload, draftPayload, language, postToFrame, themeSnapshot]);

  useEffect(() => {
    const syncTheme = () => {
      const next = readHostTheme(iframeRef.current);
      setThemeSnapshot((cur) =>
        cur.accent === next.accent && cur.colorScheme === next.colorScheme && cur.density === next.density ? cur : next,
      );
    };
    syncTheme();
    const observer = typeof MutationObserver === "function" ? new MutationObserver(syncTheme) : null;
    if (observer && typeof document !== "undefined") {
      observer.observe(document.documentElement, {
        attributeFilter: ["style", "data-color-scheme", "data-density"],
        attributes: true,
      });
    }
    return () => observer?.disconnect();
  }, []);

  useEffect(() => {
    postToFrame({ __shinsekai: "plugin-host", theme: themeSnapshot, type: "theme.change" });
    postToFrame({ __shinsekai: "plugin-host", language, type: "locale.change" });
  }, [language, postToFrame, themeSnapshot]);

  useEffect(() => {
    postToFrame({ __shinsekai: "plugin-setup", catalog: catalogPayload, type: "setup.catalog" });
  }, [catalogPayload, postToFrame]);

  useEffect(() => {
    postToFrame({ __shinsekai: "plugin-setup", draft: draftPayload, type: "setup.draft" });
  }, [draftPayload, postToFrame]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      if (targetOrigin && targetOrigin !== "*" && event.origin !== targetOrigin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object" || data.__shinsekai !== "plugin-setup") return;

      const reqId = typeof data.requestId === "string" ? data.requestId : "";
      if (data.type === "setup.draft.patch") {
        ctxRef.current.applySetupDraftPatch(sanitizeSetupDraftPatch(data.patch));
        return;
      }
      if (data.type === "setup.picker.characters" && reqId) {
        if (pendingPickerRef.current) {
          sendResponse(pendingPickerRef.current.requestId, { confirmed: false });
        }
        pendingPickerRef.current = { kind: "characters", requestId: reqId };
        ctxRef.current.openCharacterDialog();
        return;
      }
      if (data.type === "setup.picker.presets" && reqId) {
        if (pendingPickerRef.current) {
          sendResponse(pendingPickerRef.current.requestId, { confirmed: false });
        }
        pendingPickerRef.current = { kind: "presets", requestId: reqId };
        ctxRef.current.setUserPromptDialogOpen(true);
        return;
      }
      if (data.type === "setup.launch" && reqId) {
        const overrides =
          data.overrides && typeof data.overrides === "object" ? sanitizeSetupDraftPatch(data.overrides) : undefined;
        void ctxRef.current.launchSetup(false, overrides).then(
          (snapshot) => sendResponse(reqId, { ok: true, snapshot }),
          (error) => sendResponse(reqId, undefined, error instanceof Error ? error.message : String(error)),
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (pendingPickerRef.current) {
        sendResponse(pendingPickerRef.current.requestId, { confirmed: false });
        pendingPickerRef.current = null;
      }
    };
  }, [sendResponse, targetOrigin]);

  const confirmCharacterPicker = useCallback(
    async (commit: CharacterConfigCommit) => {
      const pending = pendingPickerRef.current;
      await ctxRef.current.confirmCharacterConfig(commit);
      if (pending?.kind === "characters") {
        pendingPickerRef.current = null;
        const allowPlayer = ctxRef.current.setup.characterConstraints.allowPlayerCharacter;
        sendResponse(pending.requestId, {
          confirmed: true,
          playerCharacter:
            allowPlayer && commit.selectedCharacters.includes(commit.playerCharacter) ? commit.playerCharacter : "",
          primaryCharacters: commit.primaryCharacters,
          selectedCharacters: commit.selectedCharacters,
        });
      }
    },
    [sendResponse],
  );

  const cancelCharacterPicker = useCallback(() => {
    ctxRef.current.setCharacterDialogOpen(false);
    if (pendingPickerRef.current?.kind === "characters") {
      sendResponse(pendingPickerRef.current.requestId, { confirmed: false });
      pendingPickerRef.current = null;
    }
  }, [sendResponse]);

  const confirmPresetPicker = useCallback(
    (commit: UserPromptCommit) => {
      ctxRef.current.handleConfirmUserPrompt(commit);
      if (pendingPickerRef.current?.kind === "presets") {
        sendResponse(pendingPickerRef.current.requestId, {
          confirmed: true,
          selectedPresetIds: commit.selectedPresetIds,
        });
        pendingPickerRef.current = null;
      }
    },
    [sendResponse],
  );

  const cancelPresetPicker = useCallback(() => {
    ctxRef.current.setUserPromptDialogOpen(false);
    if (pendingPickerRef.current?.kind === "presets") {
      sendResponse(pendingPickerRef.current.requestId, { confirmed: false });
      pendingPickerRef.current = null;
    }
  }, [sendResponse]);

  return {
    cancelCharacterPicker,
    cancelPresetPicker,
    confirmCharacterPicker,
    confirmPresetPicker,
    iframeRef,
    onFrameLoad: pushAll,
    src,
  };
}
