import { useLayoutEffect, useRef } from "react";
import { AudioLines, ImageIcon, Info, Sparkles, TriangleAlert, Wrench, type LucideIcon } from "lucide-react";

import type { ChatBusyKind, ChatNotificationKind } from "../../../shared/platform/types";
import { layerClassName } from "../chatStageUtils";

/** CSS custom property the busy pill reads to sit below a visible notification pill. */
export const STATUS_NOTIFICATION_OFFSET_VAR = "--stage-status-notification-offset";
const STATUS_STACK_GAP_PX = 8;

const statusIcons: Record<ChatBusyKind, LucideIcon> = {
  error: TriangleAlert,
  media: ImageIcon,
  reply: Sparkles,
  system: Info,
  tool: Wrench,
  voice: AudioLines,
};

function StatusIcon({ kind }: { kind: ChatBusyKind }) {
  const Icon = statusIcons[kind] ?? Sparkles;
  return (
    <span aria-hidden className="chat-stage__status-icon">
      <Icon className="chat-stage__status-icon-svg" />
    </span>
  );
}

export function BusyLayer({ hidden, kind = "reply", text }: { hidden: boolean; kind?: ChatBusyKind; text?: string }) {
  if (hidden || !text) {
    return null;
  }
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("chat-stage__busy", hidden)}
      data-chat-stage-hitbox="true"
      data-status-kind={kind}
      hidden={hidden}
      role="status"
    >
      <StatusIcon kind={kind} />
      <span className="chat-stage__status-text">{text}</span>
    </div>
  );
}

/**
 * Publishes the notification pill's height on the enclosing stage so the busy pill stacks
 * underneath it on the right rail instead of overlapping it.
 */
function useNotificationStackOffset(active: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const stage = element?.closest<HTMLElement>(".chat-stage");
    if (!active || !element || !stage) {
      return;
    }
    const publish = () => {
      stage.style.setProperty(STATUS_NOTIFICATION_OFFSET_VAR, `${element.offsetHeight + STATUS_STACK_GAP_PX}px`);
    };
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      stage.style.removeProperty(STATUS_NOTIFICATION_OFFSET_VAR);
    };
  }, [active]);
  return ref;
}

export function NotificationLayer({
  hidden,
  kind = "system",
  spritesVisible,
  text,
}: {
  hidden: boolean;
  kind?: ChatNotificationKind;
  spritesVisible: boolean;
  text?: string;
}) {
  const visible = !hidden && Boolean(text);
  const ref = useNotificationStackOffset(visible);
  if (!visible) {
    return null;
  }
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("chat-stage__notification", hidden)}
      data-chat-stage-hitbox="true"
      data-sprites-visible={spritesVisible ? "true" : "false"}
      data-status-kind={kind}
      hidden={hidden}
      ref={ref}
      role="status"
    >
      <StatusIcon kind={kind} />
      <span className="chat-stage__status-text">{text}</span>
    </div>
  );
}
