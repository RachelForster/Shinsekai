import { useCallback, useEffect, useRef, type RefObject } from "react";

import type { FrontendLanguage } from "../../../shared/i18n";
import type { ChatBehaviorState, PluginBehaviorEvent, PluginStageLayerSlot } from "../../../shared/platform/types";
import { readHostTheme, type HostThemeSnapshot } from "../../../shared/plugin/PluginIframeHost";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";

const MAX_PENDING_BEHAVIOR_EVENTS = 32;

export interface PluginStageMediaSnapshot {
  dialogVisible: boolean;
  embedded: boolean;
  inputVisible: boolean;
  motions: Record<string, { motion: string; seq: number }>;
  speaker: string;
  sprites: Array<{ characterName: string; path: string }>;
  status: string;
  visibleLayers?: string[];
}

export interface PluginLayerMetaSnapshot {
  floating: boolean;
  interactive: boolean;
  layerId?: string;
  slot?: PluginStageLayerSlot;
}

export function usePluginOverlayBridge({
  behavior,
  floating,
  frameRef,
  interactive,
  language,
  layerId,
  layerSlot,
  onClose,
  onLayerFloatingChange,
  onLayerInteractiveChange,
  pageSrc,
  stageMedia,
  subscribeBehaviorEvents,
  syncHostTheme,
  target,
}: {
  behavior?: ChatBehaviorState | null;
  floating: boolean;
  frameRef: RefObject<HTMLIFrameElement | null>;
  interactive: boolean;
  language: FrontendLanguage;
  layerId?: string;
  layerSlot?: PluginStageLayerSlot;
  onClose: () => void;
  onLayerFloatingChange?: (floating: boolean) => void;
  onLayerInteractiveChange?: (interactive: boolean) => void;
  pageSrc?: string;
  stageMedia?: PluginStageMediaSnapshot | null;
  subscribeBehaviorEvents?: (listener: (event: PluginBehaviorEvent) => void, pluginId?: string) => () => void;
  syncHostTheme: boolean;
  target: PluginPageTarget;
}) {
  const frameLoadedRef = useRef(false);
  const hadPluginBehaviorRef = useRef(false);
  const pendingEventsRef = useRef<PluginBehaviorEvent[]>([]);
  const themeRef = useRef<HostThemeSnapshot>(readHostTheme(null));
  const pageSrcRef = useRef(pageSrc);
  pageSrcRef.current = pageSrc;
  const lastLoadSyncedRef = useRef<{
    behaviorState?: () => void;
    hostSync?: {
      fn: (theme: HostThemeSnapshot, nextLanguage: FrontendLanguage) => void;
      language: FrontendLanguage;
    };
    layerMeta?: () => void;
    presentation?: () => void;
    stageMedia?: () => void;
  }>({});

  useEffect(() => {
    frameLoadedRef.current = false;
    hadPluginBehaviorRef.current = false;
    pendingEventsRef.current = [];
    lastLoadSyncedRef.current = {};
  }, [target.pageId, target.pluginId]);

  const postRawToFrame = useCallback(
    (payload: Record<string, unknown>) => {
      const currentPageSrc = pageSrcRef.current;
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || !currentPageSrc) {
        return false;
      }
      try {
        const targetOrigin = new URL(currentPageSrc, window.location.href).origin;
        frameWindow.postMessage(payload, targetOrigin);
        return true;
      } catch {
        return false;
      }
    },
    [frameRef],
  );

  const postToPluginFrame = useCallback(
    (message: Record<string, unknown>) =>
      postRawToFrame({
        __shinsekai: "plugin-page",
        ...message,
      }),
    [postRawToFrame],
  );

  const postHostSync = useCallback(
    (theme: HostThemeSnapshot, nextLanguage: FrontendLanguage) => {
      if (!syncHostTheme || !frameLoadedRef.current) {
        return;
      }
      postRawToFrame({ __shinsekai: "plugin-host", theme, type: "theme.change" });
      postRawToFrame({ __shinsekai: "plugin-host", language: nextLanguage, type: "locale.change" });
      postRawToFrame({
        __shinsekai: "plugin-host",
        context: {
          entityId: "",
          entityType: "chat-session",
          extra: {},
          page: "chat-stage",
          slot: layerSlot ?? "",
          surface: "page",
        },
        type: "context.change",
      });
    },
    [layerSlot, postRawToFrame, syncHostTheme],
  );

  const postLayerMeta = useCallback(() => {
    if (!frameLoadedRef.current || (layerSlot === undefined && layerId === undefined)) {
      return;
    }
    const layer: PluginLayerMetaSnapshot = {
      floating,
      interactive,
      ...(layerId !== undefined ? { layerId } : {}),
      ...(layerSlot !== undefined ? { slot: layerSlot } : {}),
    };
    postToPluginFrame({ layer, type: "layer.change" });
  }, [floating, interactive, layerId, layerSlot, postToPluginFrame]);

  const postPresentation = useCallback(() => {
    if (!target.presentationId) {
      return;
    }
    postToPluginFrame({
      payload: target.payload ?? {},
      presentationId: target.presentationId,
      type: "present",
    });
  }, [postToPluginFrame, target.payload, target.presentationId]);

  const postBehaviorState = useCallback(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    if (behavior && behavior.pluginId === target.pluginId) {
      hadPluginBehaviorRef.current = true;
      postToPluginFrame({
        behavior,
        type: "behavior.state",
      });
      return;
    }
    if (!behavior && hadPluginBehaviorRef.current) {
      hadPluginBehaviorRef.current = false;
      postToPluginFrame({
        behavior: null,
        type: "behavior.state",
      });
    }
  }, [behavior, postToPluginFrame, target.pluginId]);

  const postStageMedia = useCallback(() => {
    if (!frameLoadedRef.current || !stageMedia) {
      return;
    }
    postToPluginFrame({
      stage: stageMedia,
      type: "stage.media",
    });
  }, [postToPluginFrame, stageMedia]);

  const postBehaviorEvent = useCallback(
    (event: PluginBehaviorEvent) => {
      if (event.pluginId !== target.pluginId) {
        return;
      }
      if (
        !frameLoadedRef.current ||
        !postToPluginFrame({
          eventType: event.eventType,
          payload: event.payload,
          pluginId: event.pluginId,
          seq: event.seq,
          type: "behavior.event",
        })
      ) {
        const queue = pendingEventsRef.current;
        if (event.seq > 0 && queue.some((item) => item.seq === event.seq)) {
          return;
        }
        queue.push(event);
        if (queue.length > MAX_PENDING_BEHAVIOR_EVENTS) {
          queue.shift();
        }
      }
    },
    [postToPluginFrame, target.pluginId],
  );
  const postBehaviorEventRef = useRef(postBehaviorEvent);
  postBehaviorEventRef.current = postBehaviorEvent;

  const flushPendingBehaviorEvents = useCallback(() => {
    if (!frameLoadedRef.current || !pendingEventsRef.current.length) {
      return;
    }
    const queued = pendingEventsRef.current.splice(0);
    for (const event of queued) {
      postBehaviorEvent(event);
    }
  }, [postBehaviorEvent]);

  useEffect(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    const alreadySynced = lastLoadSyncedRef.current.presentation === postPresentation;
    lastLoadSyncedRef.current.presentation = undefined;
    if (!alreadySynced) {
      postPresentation();
    }
  }, [postPresentation]);

  useEffect(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    const alreadySynced = lastLoadSyncedRef.current.behaviorState === postBehaviorState;
    lastLoadSyncedRef.current.behaviorState = undefined;
    if (!alreadySynced) {
      postBehaviorState();
    }
  }, [postBehaviorState]);

  useEffect(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    const alreadySynced = lastLoadSyncedRef.current.stageMedia === postStageMedia;
    lastLoadSyncedRef.current.stageMedia = undefined;
    if (!alreadySynced) {
      postStageMedia();
    }
  }, [postStageMedia]);

  useEffect(() => {
    if (!frameLoadedRef.current) {
      return;
    }
    const alreadySynced = lastLoadSyncedRef.current.layerMeta === postLayerMeta;
    lastLoadSyncedRef.current.layerMeta = undefined;
    if (!alreadySynced) {
      postLayerMeta();
    }
  }, [postLayerMeta]);

  useEffect(() => {
    if (!syncHostTheme) {
      return;
    }
    const syncTheme = () => {
      const next = readHostTheme(frameRef.current);
      const prev = themeRef.current;
      if (prev.accent === next.accent && prev.colorScheme === next.colorScheme && prev.density === next.density) {
        return;
      }
      themeRef.current = next;
      postHostSync(next, language);
    };
    themeRef.current = readHostTheme(frameRef.current);
    const alreadySynced =
      lastLoadSyncedRef.current.hostSync?.fn === postHostSync &&
      lastLoadSyncedRef.current.hostSync?.language === language;
    lastLoadSyncedRef.current.hostSync = undefined;
    if (!alreadySynced) {
      postHostSync(themeRef.current, language);
    }

    const observer = typeof MutationObserver === "function" ? new MutationObserver(syncTheme) : null;
    if (observer && typeof document !== "undefined") {
      observer.observe(document.documentElement, {
        attributeFilter: ["style", "data-color-scheme", "data-density"],
        attributes: true,
      });
    }
    const mediaQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    mediaQuery?.addEventListener?.("change", syncTheme);
    return () => {
      observer?.disconnect();
      mediaQuery?.removeEventListener?.("change", syncTheme);
    };
  }, [frameRef, language, postHostSync, syncHostTheme]);

  useEffect(() => {
    if (!subscribeBehaviorEvents) {
      return;
    }
    return subscribeBehaviorEvents((event) => {
      postBehaviorEventRef.current(event);
    }, target.pluginId);
  }, [subscribeBehaviorEvents, target.pluginId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) {
        return;
      }
      const currentPageSrc = pageSrcRef.current;
      if (currentPageSrc) {
        try {
          const expectedOrigin = new URL(currentPageSrc, window.location.href).origin;
          if (expectedOrigin && expectedOrigin !== "*" && event.origin && event.origin !== expectedOrigin) {
            return;
          }
        } catch {
          return;
        }
      }
      const msg = event.data as {
        __shinsekai?: string;
        floating?: unknown;
        interactive?: unknown;
        type?: string;
      } | null;
      if (!msg || msg.__shinsekai !== "plugin-layer") {
        return;
      }
      if (msg.type === "close") {
        onClose();
      } else if (msg.type === "setInteractive" && typeof msg.interactive === "boolean") {
        onLayerInteractiveChange?.(msg.interactive);
      } else if (msg.type === "setFloating" && typeof msg.floating === "boolean") {
        onLayerFloatingChange?.(msg.floating);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameRef, onClose, onLayerFloatingChange, onLayerInteractiveChange]);

  const handleFrameLoad = useCallback(() => {
    frameLoadedRef.current = true;
    const hostTheme = readHostTheme(frameRef.current);
    themeRef.current = hostTheme;
    lastLoadSyncedRef.current = {
      behaviorState: postBehaviorState,
      hostSync: syncHostTheme ? { fn: postHostSync, language } : undefined,
      layerMeta: postLayerMeta,
      presentation: postPresentation,
      stageMedia: postStageMedia,
    };
    postHostSync(hostTheme, language);
    postPresentation();
    postBehaviorState();
    postLayerMeta();
    postStageMedia();
    flushPendingBehaviorEvents();
  }, [
    flushPendingBehaviorEvents,
    frameRef,
    language,
    postBehaviorState,
    postHostSync,
    postLayerMeta,
    postPresentation,
    postStageMedia,
    syncHostTheme,
  ]);

  return { handleFrameLoad };
}
