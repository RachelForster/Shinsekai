import type { ReactNode } from "react";
import {
  Activity,
  BookOpen,
  Bot,
  Camera,
  CircleUserRound,
  FileText,
  ImagePlus,
  Laptop,
  Layers,
  Palette,
  ShieldCheck,
} from "lucide-react";

import type { TranslateFn } from "../../../shared/i18n";
import type { ChatAttachmentInput } from "../../../shared/platform/types";
import type { AgentWorkWindowState } from "../hooks/useAgentWorkWindow";
import type { MobileDialogControlItem } from "./DialogStageMobileControls";

/** What the phone's row of icons and its "more" drawer offer besides the stage toolbar's own controls. */
export interface DialogStagePhoneBar {
  /** The assistant's work window; left out where no computer runs an assistant. */
  agentWork?: Pick<AgentWorkWindowState, "close" | "isOpen" | "open">;
  /** What can be added to a message. */
  attachments: {
    /** Nothing can be added right now (a replay, or the input is switched off). */
    disabled?: boolean;
    onPick: (kind: ChatAttachmentInput["kind"]) => void;
    onTakePhoto?: () => void;
  };
  floatingDisabled?: boolean;
  /** The Android floating window; left out where the device has none. */
  onEnterFloating?: () => void;
  /** The plugin stage layers' manager; left out while no plugin layer is on the stage. */
  onOpenLayers?: () => void;
  onOpenNovelChapters?: () => void;
  onOpenRuntimeMode?: () => void;
  onOpenThemes?: () => void;
  onToggleUsage?: () => void;
  usageOpen?: boolean;
  /** Voice input is available on this stage. */
  voice: boolean;
}

/** One button of the row, where the label is only read out, or of the drawer, where it stands under the icon. */
export interface PhoneBarItem {
  active?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  id: string;
  label: string;
  onClick: () => void;
}

function fromControl(item: MobileDialogControlItem | undefined, label?: string): PhoneBarItem | undefined {
  return item
    ? {
        active: item.active,
        disabled: item.disabled,
        icon: item.icon,
        id: item.id,
        label: label ?? item.label,
        onClick: item.onClick,
      }
    : undefined;
}

const present = (items: Array<PhoneBarItem | undefined>) => items.filter((item): item is PhoneBarItem => Boolean(item));

/** The icons on the row, in order; "more" follows them. Without a message field there is nothing to attach to. */
export function buildPhoneRowItems(
  controls: Partial<Record<string, MobileDialogControlItem>>,
  { attachments }: DialogStagePhoneBar,
  { composer, t }: { composer: boolean; t: TranslateFn },
): PhoneBarItem[] {
  return present([
    fromControl(controls.asr, controls.asr?.ariaLabel),
    composer
      ? {
          disabled: attachments.disabled,
          icon: <ImagePlus aria-hidden />,
          id: "attach-image",
          label: t("chat.input.attachImage"),
          onClick: () => attachments.onPick("image"),
        }
      : undefined,
    composer && attachments.onTakePhoto
      ? {
          disabled: attachments.disabled,
          icon: <Camera aria-hidden />,
          id: "take-photo",
          label: t("chat.input.takePhoto"),
          onClick: attachments.onTakePhoto,
        }
      : undefined,
    fromControl(controls.history, t("chat.mobile.history")),
    fromControl(controls.auto, controls.auto?.ariaLabel),
  ]);
}

/**
 * The "more" drawer's buttons, in order: the six the design names first, then everything else the
 * stage's toolbars offer and the row has no icon for. Closing the chat is the drawer's last button.
 */
export function buildPhoneMoreItems(
  controls: Partial<Record<string, MobileDialogControlItem>>,
  {
    agentWork,
    attachments,
    floatingDisabled,
    onEnterFloating,
    onOpenLayers,
    onOpenNovelChapters,
    onOpenRuntimeMode,
    onOpenThemes,
    onToggleUsage,
    usageOpen,
  }: DialogStagePhoneBar,
  {
    composer,
    levelOpen,
    onToggleLevel,
    t,
  }: { composer: boolean; levelOpen: boolean; onToggleLevel: () => void; t: TranslateFn },
): PhoneBarItem[] {
  return present([
    fromControl(controls.reroll, t("chat.toolbar.reroll")),
    fromControl(controls["chat-settings"], t("chat.input.settings")),
    onOpenThemes && {
      icon: <Palette aria-hidden />,
      id: "theme",
      label: t("chat.mobile.theme"),
      onClick: onOpenThemes,
    },
    onOpenRuntimeMode && {
      icon: <Laptop aria-hidden />,
      id: "runtime-mode",
      label: t("chat.mobile.connectPc"),
      onClick: onOpenRuntimeMode,
    },
    onToggleUsage && {
      active: Boolean(usageOpen),
      icon: <Activity aria-hidden />,
      id: "usage",
      label: t("chat.mobile.usage"),
      onClick: onToggleUsage,
    },
    agentWork && {
      active: agentWork.isOpen,
      icon: <Bot aria-hidden />,
      id: "agent-work",
      label: t("chat.mobile.assistant"),
      onClick: () => (agentWork.isOpen ? agentWork.close() : agentWork.open()),
    },
    agentWork && {
      active: levelOpen,
      icon: <ShieldCheck aria-hidden />,
      id: "agent-level",
      label: t("agent.level.title"),
      onClick: onToggleLevel,
    },
    fromControl(controls.config, t("chat.mobile.appearance")),
    composer
      ? {
          disabled: attachments.disabled,
          icon: <FileText aria-hidden />,
          id: "attach-file",
          label: t("chat.input.attachFile"),
          onClick: () => attachments.onPick("file"),
        }
      : undefined,
    fromControl(controls.outfit),
    fromControl(controls["video-call"]),
    fromControl(controls["screen-share"]),
    fromControl(controls["screen-settings"]),
    onOpenNovelChapters && {
      icon: <BookOpen aria-hidden />,
      id: "novel-chapters",
      label: t("novel.drawer.title"),
      onClick: onOpenNovelChapters,
    },
    onOpenLayers && {
      icon: <Layers aria-hidden />,
      id: "layers",
      label: t("plugin.stage.layersTitle"),
      onClick: onOpenLayers,
    },
    onEnterFloating && {
      disabled: floatingDisabled,
      icon: <CircleUserRound aria-hidden />,
      id: "floating",
      label: t("chat.mini.enter"),
      onClick: onEnterFloating,
    },
  ]);
}
