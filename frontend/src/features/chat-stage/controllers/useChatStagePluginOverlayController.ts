import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Location, NavigateFunction } from "react-router-dom";

import type {
  ChatAttachmentInput,
  ChatCommand,
  PluginBehaviorEvent,
  PluginPagePresentation,
  PluginStageLayerOptions,
} from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import type { ChatStageState } from "../chatState";
import type { ActivePluginStageLayer } from "../layers/pluginStageLayers";
import type { BuiltinStageLayerId } from "../layers/types";
import { PLUGIN_REPLACEABLE_LAYERS } from "../layers/zIndex";
import { withChatRouteInputState } from "./chatStageRouteState";

const MAX_QUEUED_BEHAVIOR_EVENTS_PER_PLUGIN = 32;

function sanitizeReplaces(raw?: readonly string[]): BuiltinStageLayerId[] {
  if (!raw?.length) {
    return [];
  }
  return raw.filter((item): item is BuiltinStageLayerId => PLUGIN_REPLACEABLE_LAYERS.has(item as BuiltinStageLayerId));
}

function buildServerStageLayerOptions(
  presentation: PluginPagePresentation,
  replaces: BuiltinStageLayerId[],
): PluginStageLayerOptions | undefined {
  const stageLayer: PluginStageLayerOptions = {
    ...(presentation.chrome !== undefined ? { chrome: presentation.chrome } : {}),
    ...(presentation.keepMounted !== undefined ? { keepMounted: presentation.keepMounted } : {}),
    ...(presentation.opaqueSurface !== undefined ? { opaqueSurface: presentation.opaqueSurface } : {}),
    ...(presentation.order !== undefined ? { order: presentation.order } : {}),
    ...(presentation.pointerMode !== undefined ? { pointerMode: presentation.pointerMode } : {}),
    ...(presentation.region !== undefined ? { region: presentation.region } : {}),
    ...(replaces.length > 0 ? { replaces } : {}),
    ...(presentation.slot !== undefined ? { slot: presentation.slot } : {}),
  };
  return Object.keys(stageLayer).length > 0 ? stageLayer : undefined;
}

function serverLayerKey(pluginId: string, presentationId: string) {
  return `server:${pluginId}\0${presentationId}`;
}

function localLayerKey(pluginId: string, pageId: string) {
  return `local:${pluginId}\0${pageId}`;
}

export interface UseChatStagePluginOverlayControllerOptions {
  inputAttachments: ChatAttachmentInput[];
  inputDraft: string;
  location: Location;
  navigate: NavigateFunction;
  pluginPagePresentations: ChatStageState["pluginPagePresentations"];
  sendCommand: (command: ChatCommand) => Promise<void>;
}

export function useChatStagePluginOverlayController({
  inputAttachments,
  inputDraft,
  location,
  navigate,
  pluginPagePresentations,
  sendCommand,
}: UseChatStagePluginOverlayControllerOptions) {
  const [localTargets, setLocalTargets] = useState<PluginPageTarget[]>([]);
  const [floatingByKey, setFloatingByKey] = useState<Record<string, boolean>>({});
  const [hiddenByKey, setHiddenByKey] = useState<Record<string, boolean>>({});
  const [interactiveByKey, setInteractiveByKey] = useState<Record<string, boolean>>({});
  const [dismissalVersion, setDismissalVersion] = useState(0);
  const locallyDismissedKeysRef = useRef(new Set<string>());
  const behaviorEventListenersRef = useRef(new Map<(event: PluginBehaviorEvent) => void, string | undefined>());
  const pendingBehaviorEventsByPluginRef = useRef(new Map<string, PluginBehaviorEvent[]>());

  const emitBehaviorEvent = useCallback((event: PluginBehaviorEvent) => {
    const existing = pendingBehaviorEventsByPluginRef.current.get(event.pluginId) ?? [];
    if (event.seq > 0 && existing.some((item) => item.seq === event.seq)) {
      return;
    }
    const nextQueue = [...existing, event].slice(-MAX_QUEUED_BEHAVIOR_EVENTS_PER_PLUGIN);
    pendingBehaviorEventsByPluginRef.current.set(event.pluginId, nextQueue);
    for (const [listener, listenerPluginId] of behaviorEventListenersRef.current.entries()) {
      if (listenerPluginId === undefined || listenerPluginId === event.pluginId) {
        listener(event);
      }
    }
  }, []);

  const subscribeBehaviorEvents = useCallback((listener: (event: PluginBehaviorEvent) => void, pluginId?: string) => {
    behaviorEventListenersRef.current.set(listener, pluginId);
    if (pluginId !== undefined) {
      const queued = pendingBehaviorEventsByPluginRef.current.get(pluginId);
      if (queued?.length) {
        for (const event of queued) {
          listener(event);
        }
      }
    } else {
      for (const queued of pendingBehaviorEventsByPluginRef.current.values()) {
        for (const event of queued) {
          listener(event);
        }
      }
    }
    return () => {
      behaviorEventListenersRef.current.delete(listener);
    };
  }, []);

  const resetPendingBehaviorEvents = useCallback(() => {
    pendingBehaviorEventsByPluginRef.current.clear();
  }, []);

  useEffect(() => {
    const activeServerKeys = new Set(
      (pluginPagePresentations ?? []).map((item) => serverLayerKey(item.pluginId, item.presentationId)),
    );
    let changed = false;
    for (const key of Array.from(locallyDismissedKeysRef.current)) {
      if (!activeServerKeys.has(key)) {
        locallyDismissedKeysRef.current.delete(key);
        changed = true;
      }
    }
    if (changed) {
      setDismissalVersion((v) => v + 1);
    }
  }, [pluginPagePresentations]);

  const activeLayers: ActivePluginStageLayer[] = useMemo(() => {
    void dismissalVersion;
    const layers: ActivePluginStageLayer[] = [];
    for (const presentation of pluginPagePresentations ?? []) {
      const key = serverLayerKey(presentation.pluginId, presentation.presentationId);
      if (locallyDismissedKeysRef.current.has(key)) {
        continue;
      }
      const replaces = sanitizeReplaces(presentation.replaces);
      const stageLayer = buildServerStageLayerOptions(presentation, replaces);
      layers.push({
        chrome: presentation.chrome,
        floatingOverride: Boolean(floatingByKey[key]),
        hiddenOverride: Boolean(hiddenByKey[key]),
        interactiveOverride: interactiveByKey[key],
        keepMounted: presentation.keepMounted ?? true,
        key,
        opaqueSurface: presentation.opaqueSurface,
        order: presentation.order ?? 50,
        pointerMode: presentation.pointerMode,
        region: presentation.region,
        replaces,
        slot: presentation.slot,
        source: "server",
        target: {
          mode: presentation.mode,
          pageId: presentation.pageId,
          payload: presentation.payload,
          pluginId: presentation.pluginId,
          presentationId: presentation.presentationId,
          ...(stageLayer ? { stageLayer } : {}),
        },
      });
    }
    for (const target of localTargets) {
      const key = localLayerKey(target.pluginId, target.pageId);
      layers.push({
        chrome: target.stageLayer?.chrome,
        floatingOverride: Boolean(floatingByKey[key]),
        hiddenOverride: Boolean(hiddenByKey[key]),
        interactiveOverride: interactiveByKey[key],
        keepMounted: target.stageLayer?.keepMounted ?? true,
        key,
        opaqueSurface: target.stageLayer?.opaqueSurface,
        order: target.stageLayer?.order ?? 50,
        pointerMode: target.stageLayer?.pointerMode,
        region: target.stageLayer?.region,
        replaces: sanitizeReplaces(target.stageLayer?.replaces),
        slot: target.stageLayer?.slot,
        source: "local",
        target,
      });
    }
    return layers;
  }, [dismissalVersion, floatingByKey, hiddenByKey, interactiveByKey, localTargets, pluginPagePresentations]);

  const clearLayerOverrides = useCallback((key: string) => {
    setFloatingByKey((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setHiddenByKey((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setInteractiveByKey((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const closePluginLayer = useCallback(
    (key: string) => {
      const matched = activeLayers.find((layer) => layer.key === key);
      clearLayerOverrides(key);
      if (matched) {
        const pluginStillActive = activeLayers.some(
          (layer) => layer.key !== key && layer.target.pluginId === matched.target.pluginId,
        );
        if (!pluginStillActive) {
          pendingBehaviorEventsByPluginRef.current.delete(matched.target.pluginId);
        }
      }
      if (key.startsWith("local:")) {
        setLocalTargets((current) => current.filter((item) => localLayerKey(item.pluginId, item.pageId) !== key));
        return;
      }
      locallyDismissedKeysRef.current.add(key);
      setDismissalVersion((v) => v + 1);
      if (matched?.target.presentationId) {
        void sendCommand({
          payload: {
            pluginId: matched.target.pluginId,
            presentationId: matched.target.presentationId,
          },
          type: "dismiss-plugin-page",
        });
      }
    },
    [activeLayers, clearLayerOverrides, sendCommand],
  );

  const setLayerFloating = useCallback((key: string, floating: boolean) => {
    setFloatingByKey((current) => {
      if (Boolean(current[key]) === floating) {
        return current;
      }
      return { ...current, [key]: floating };
    });
  }, []);

  const toggleLayerHidden = useCallback((key: string) => {
    setHiddenByKey((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  const setLayerInteractive = useCallback((key: string, interactive: boolean) => {
    setInteractiveByKey((current) => {
      if (current[key] === interactive) {
        return current;
      }
      return { ...current, [key]: interactive };
    });
  }, []);

  const resetLayerOverrides = useCallback(() => {
    setFloatingByKey({});
    setInteractiveByKey({});
    setLocalTargets([]);
    const nextHidden: Record<string, boolean> = {};
    for (const layer of activeLayers) {
      if (layer.source === "server") {
        nextHidden[layer.key] = true;
      }
    }
    setHiddenByKey(nextHidden);
  }, [activeLayers]);

  const overlayTarget = activeLayers.length > 0 ? activeLayers[activeLayers.length - 1].target : null;
  const closePluginPageOverlay = useCallback(() => {
    const last = activeLayers.at(-1);
    if (last) {
      closePluginLayer(last.key);
    }
  }, [activeLayers, closePluginLayer]);

  const openPluginPage = useCallback(
    ({ mode, pageId, pluginId, stageLayer }: PluginPageTarget) => {
      if (mode === "overlay" || mode === "layer") {
        const key = localLayerKey(pluginId, pageId);
        clearLayerOverrides(key);
        setLocalTargets((current) => [
          ...current.filter((item) => localLayerKey(item.pluginId, item.pageId) !== key),
          { mode, pageId, pluginId, ...(stageLayer ? { stageLayer } : {}) },
        ]);
        return;
      }
      navigate(
        { pathname: "/settings/plugins", search: location.search },
        {
          state: {
            pageId,
            pluginId,
            returnTo: {
              hash: location.hash,
              pathname: location.pathname,
              search: location.search,
              state: withChatRouteInputState(location.state, {
                inputAttachments,
                inputDraft,
              }),
            },
          },
        },
      );
    },
    [
      clearLayerOverrides,
      inputAttachments,
      inputDraft,
      location.hash,
      location.pathname,
      location.search,
      location.state,
      navigate,
    ],
  );

  return {
    activeLayers,
    closePluginLayer,
    closePluginPageOverlay,
    emitBehaviorEvent,
    openPluginPage,
    overlayTarget,
    resetLayerOverrides,
    resetPendingBehaviorEvents,
    setLayerFloating,
    setLayerInteractive,
    subscribeBehaviorEvents,
    toggleLayerHidden,
  };
}
