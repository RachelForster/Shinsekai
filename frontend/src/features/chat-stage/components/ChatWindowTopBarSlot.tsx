import type { ReactNode } from "react";

import { DesktopTitleBar } from "../../../shared/desktop/DesktopChrome";
import type { ChatWindowTopBarPolicy } from "../../../shared/platform/types";

export const CHAT_WINDOW_TOPBAR_SLOT = "chat-window-topbar" as const;

export type ChatWindowTopBarVisibilitySource = "unavailable" | "host" | "behavior" | "background-default";

export interface ChatWindowTopBarResolution {
  effectivePolicy: ChatWindowTopBarPolicy;
  source: ChatWindowTopBarVisibilitySource;
  visible: boolean;
}

export interface ResolveChatWindowTopBarVisibilityInput {
  behaviorPolicy?: ChatWindowTopBarPolicy | null;
  hostOverride?: ChatWindowTopBarPolicy | null;
  miniAvatarActive: boolean;
  standaloneDesktopWindow: boolean;
  transparentBackground: boolean;
}

export function resolveChatWindowTopBarVisibility({
  behaviorPolicy,
  hostOverride,
  miniAvatarActive,
  standaloneDesktopWindow,
  transparentBackground,
}: ResolveChatWindowTopBarVisibilityInput): ChatWindowTopBarResolution {
  if (!standaloneDesktopWindow || miniAvatarActive) {
    return {
      effectivePolicy: "hide",
      source: "unavailable",
      visible: false,
    };
  }

  if (hostOverride === "show" || hostOverride === "hide") {
    return {
      effectivePolicy: hostOverride,
      source: "host",
      visible: hostOverride === "show",
    };
  }

  if (behaviorPolicy === "show" || behaviorPolicy === "hide") {
    return {
      effectivePolicy: behaviorPolicy,
      source: "behavior",
      visible: behaviorPolicy === "show",
    };
  }

  return {
    effectivePolicy: "auto",
    source: "background-default",
    visible: !transparentBackground,
  };
}

export interface ChatWindowTopBarSlotRenderContext {
  onClose: () => Promise<void>;
  slotId: typeof CHAT_WINDOW_TOPBAR_SLOT;
  source: ChatWindowTopBarVisibilitySource;
  visible: boolean;
}

export interface ChatWindowTopBarSlotProps {
  onClose: () => Promise<void>;
  renderSlot?: (context: ChatWindowTopBarSlotRenderContext) => ReactNode;
  source: ChatWindowTopBarVisibilitySource;
  visible: boolean;
}

export function ChatWindowTopBarSlot({ onClose, renderSlot, source, visible }: ChatWindowTopBarSlotProps) {
  if (!visible) {
    return null;
  }
  if (renderSlot) {
    return (
      <div
        className="chat-stage-window__topbar"
        data-chat-stage-hitbox="true"
        data-window-slot={CHAT_WINDOW_TOPBAR_SLOT}
        data-window-slot-source={source}
      >
        {renderSlot({ onClose, slotId: CHAT_WINDOW_TOPBAR_SLOT, source, visible })}
      </div>
    );
  }
  return (
    <DesktopTitleBar
      className="chat-stage-window__topbar"
      hitTarget
      onClose={onClose}
      slotId={CHAT_WINDOW_TOPBAR_SLOT}
      slotSource={source}
    />
  );
}
