import type { SyntheticEvent } from "react";

import { fileUrl } from "../../entities/files/repository";
import type { MessageKey } from "../../shared/i18n";
import { isStandaloneRuntimeActive } from "../../shared/platform/runtimeTarget";
import type { ChatTransportMode, ChatTransportState } from "../../shared/platform/types";

interface ChatStagePageLocation {
  hostname: string;
  protocol: string;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost", "tauri.localhost", "shinsekai.localhost"]);

function isLoopbackHost(hostname: string) {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function isRemoteMobileAccessPage(
  location: ChatStagePageLocation | undefined = typeof window !== "undefined" ? window.location : undefined,
) {
  return Boolean(location && /^https?:$/.test(location.protocol) && !isLoopbackHost(location.hostname));
}

export function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

function eventTargetElement(target: EventTarget | null) {
  if (target instanceof Element) {
    return target;
  }
  if (target instanceof Node) {
    return target.parentElement;
  }
  return null;
}

export function isChatStageHitbox(target: EventTarget | null) {
  return Boolean(eventTargetElement(target)?.closest("[data-chat-stage-hitbox='true']"));
}

export function isPointInsideChatStageHitbox(x: number, y: number) {
  const hitboxes = document.querySelectorAll<HTMLElement>("[data-chat-stage-hitbox='true']");
  for (const hitbox of hitboxes) {
    if (hitbox.hidden || hitbox.getAttribute("aria-hidden") === "true") {
      continue;
    }
    const rect = hitbox.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      return true;
    }
  }
  return false;
}

export function layerClassName(base: string, hidden: boolean) {
  return classNames(base, hidden && "chat-stage__layer--hidden");
}

export function hideBrokenStageAsset(event: SyntheticEvent<HTMLImageElement | HTMLVideoElement>) {
  event.currentTarget.dataset.loadState = "error";
}

export function stageAssetUrl(path?: string) {
  if (!path) {
    return "";
  }
  if (/^https?:\/\//i.test(path) && typeof window !== "undefined") {
    try {
      const assetUrl = new URL(path);
      const pageUrl = window.location;
      const assetIsLoopback = isLoopbackHost(assetUrl.hostname);
      const pageIsRemote = isRemoteMobileAccessPage(pageUrl);
      if (assetIsLoopback && pageIsRemote) {
        assetUrl.protocol = pageUrl.protocol;
        assetUrl.host = pageUrl.host;
        return assetUrl.toString();
      }
    } catch {
      // Fall through to the existing path handling.
    }
  }
  if (/^(?:https?:|data:|blob:)/i.test(path)) {
    return path;
  }
  if (/^\/assets\//i.test(path) && !isStandaloneRuntimeActive()) {
    return path;
  }
  return fileUrl(path);
}

export function transportStatusText(
  t: (key: MessageKey) => string,
  state: ChatTransportState,
  mode: ChatTransportMode,
) {
  if (state === "connected") {
    return mode === "websocket" ? t("chat.transport.connected") : t("chat.transport.snapshot");
  }
  if (state === "polling") {
    return t("chat.transport.polling");
  }
  if (state === "reconnecting") {
    return t("chat.transport.reconnecting");
  }
  return t("chat.transport.connecting");
}

const RUNTIME_STATUS_KEYS: Record<string, MessageKey> = {
  error: "chat.runtimeStatus.error",
  generating: "chat.runtimeStatus.generating",
  idle: "chat.runtimeStatus.idle",
  initializing: "chat.runtimeStatus.initializing",
  listening: "chat.runtimeStatus.listening",
  paused: "chat.runtimeStatus.paused",
  replaying: "chat.runtimeStatus.replaying",
  speaking: "chat.runtimeStatus.speaking",
  streaming: "chat.runtimeStatus.streaming",
};

/** The character-voiced wording of a runtime status; an unknown status is shown as it came. */
export function runtimeStatusText(t: (key: MessageKey) => string, status: string) {
  const key = RUNTIME_STATUS_KEYS[status];
  return key ? t(key) : status;
}
