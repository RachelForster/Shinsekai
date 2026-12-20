import { useLayoutEffect, useState } from "react";
import { Bot, Camera, FileText, ImagePlus, ShieldCheck } from "lucide-react";

import type { TranslateFn } from "../../../shared/i18n";
import type { AgentWorkWindowState } from "../hooks/useAgentWorkWindow";
import {
  selectDialogControls,
  type MobileDialogControlItem,
  type MobileDialogControlPartition,
} from "./DialogStageMobileControls";

/** The row of icons under the input field. These stay on it; the rest opens from "more". */
const INLINE = ["asr", "attach-image", "take-photo", "history", "auto"] as const;
const OVERFLOW = [
  "agent-work",
  "agent-level",
  "outfit",
  "attach-file",
  "reroll",
  "chat-settings",
  "config",
  "screen-share",
  "screen-settings",
  "video-call",
  "close",
] as const;

export interface DialogStagePhoneBar {
  /** The assistant's work window; left out where no computer runs an assistant. */
  agentWork?: Pick<AgentWorkWindowState, "close" | "isOpen" | "open">;
  /** Attachments cannot be added right now (replay, or the input is disabled). */
  disabled?: boolean;
  onPickAttachments: (kind: "image" | "file") => void;
  onTakePhoto?: () => void;
  /** Voice input is available on this stage. */
  voice: boolean;
}

/** The input bar's slot for the phone bar, in the same stage as the marker. */
export function usePhoneBarSlot(markerRef: { current: HTMLElement | null }, enabled: boolean): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const stage = enabled ? markerRef.current?.closest<HTMLElement>(".chat-stage") : null;
    if (!stage) {
      setSlot(null);
      return;
    }
    const sync = () => {
      const next = stage.querySelector<HTMLElement>(".input-layer__phone-bar");
      setSlot((current) => (current === next ? current : next));
    };
    sync();
    if (typeof MutationObserver === "undefined") {
      return;
    }
    const observer = new MutationObserver(sync);
    observer.observe(stage, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [enabled, markerRef]);
  return enabled ? slot : null;
}

/** The stage's controls and the phone's own ones, on the row and behind "more". */
export function partitionPhoneBarControls(
  controls: Partial<Record<string, MobileDialogControlItem>>,
  { agentWork, disabled, onPickAttachments, onTakePhoto }: DialogStagePhoneBar,
  { levelOpen, onToggleLevel, t }: { levelOpen: boolean; onToggleLevel: () => void; t: TranslateFn },
): MobileDialogControlPartition<MobileDialogControlItem> {
  const catalog: Partial<Record<string, MobileDialogControlItem>> = {
    ...controls,
    "agent-level": agentWork && {
      active: levelOpen,
      ariaHasPopup: "dialog",
      ariaLabel: t("agent.level.title"),
      icon: <ShieldCheck aria-hidden className="button__icon" />,
      id: "agent-level",
      label: t("agent.level.title"),
      onClick: onToggleLevel,
    },
    "agent-work": agentWork && {
      active: agentWork.isOpen,
      ariaLabel: t("agent.work.title"),
      icon: <Bot aria-hidden className="button__icon" />,
      id: "agent-work",
      label: t("agent.work.title"),
      onClick: () => (agentWork.isOpen ? agentWork.close() : agentWork.open()),
    },
    "attach-file": {
      ariaLabel: t("chat.input.attachFile"),
      disabled,
      icon: <FileText aria-hidden className="button__icon" />,
      id: "attach-file",
      label: t("chat.input.attachFile"),
      onClick: () => onPickAttachments("file"),
    },
    "attach-image": {
      ariaLabel: t("chat.input.attachImage"),
      disabled,
      icon: <ImagePlus aria-hidden className="button__icon" />,
      id: "attach-image",
      label: t("chat.input.attachImage"),
      onClick: () => onPickAttachments("image"),
    },
    "take-photo": onTakePhoto && {
      ariaLabel: t("chat.input.takePhoto"),
      disabled,
      icon: <Camera aria-hidden className="button__icon" />,
      id: "take-photo",
      label: t("chat.input.takePhoto"),
      onClick: onTakePhoto,
    },
  };
  return {
    inlineBuiltins: selectDialogControls(catalog, INLINE),
    overflowBuiltins: selectDialogControls(catalog, OVERFLOW),
    showMenu: true,
  };
}
