import type { LucideIcon } from "lucide-react";

import type { MessageKey, TranslateFn } from "../../shared/i18n";
import type {
  ImAttachment,
  ImCallMode,
  ImCallRecordOutcome,
  ImCallState,
  ImMessage,
  ImMessageSegment,
  ImThreadContext,
  ImThreadSummary,
  PortraitCrop,
} from "../../shared/platform/types";
import type { ToastPayload } from "../../shared/ui";
import type { ImCallRecordData } from "./callRecord";

export type ImActionSlot = "header" | "composer-left" | "composer-right";

export type ImPopoverId = "emoji" | "outfit" | "more" | "send-mode";

export type ImSendKeyMode = "enter" | "ctrl-enter";

export interface ImActionButtonState {
  active?: boolean;
  badge?: boolean | number;
  disabled?: boolean;
  hidden?: boolean;
  labelKey?: MessageKey;
  loading?: boolean;
}

export interface ImControllerContext {
  activeThread: ImThreadSummary | null;
  asrRecording: boolean;
  asrTranscribing: boolean;
  callState: ImCallState;
  closePopovers: () => void;
  context: ImThreadContext | null;
  hasSwitchableOutfits: boolean;
  messages: readonly ImMessage[];
  openHistory: () => void;
  openPopover: ImPopoverId | null;
  openTemplateStudio: () => void;
  openThreadSettings: () => void;
  pickAttachments: (kind: "image" | "file") => void;
  rerollLastTurn: () => Promise<void>;
  screenShareStarting: boolean;
  screenShareStream: MediaStream | null;
  screenSharing: boolean;
  sending: boolean;
  showToast: (payload: ToastPayload) => void;
  startCall: (mode: ImCallMode) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  hangUpCall: (outcome?: ImCallRecordOutcome) => Promise<void>;
  t: TranslateFn;
  togglePopover: (id: ImPopoverId) => void;
  toggleScreenShare: () => void;
  toggleVoiceInput: () => Promise<void>;
  typingSpeaker?: string | null;
  uploadFiles: (files: File[]) => Promise<void>;
}

export interface ImActionController {
  readonly activeIcon?: LucideIcon;
  readonly execute: (ctx: ImControllerContext) => void | Promise<void>;
  readonly getState?: (ctx: ImControllerContext) => ImActionButtonState;
  readonly icon: LucideIcon;
  readonly id: string;
  readonly labelKey: MessageKey;
  readonly order: number;
  readonly popoverId?: ImPopoverId;
  readonly slot: ImActionSlot;
}

export interface ImMessageAttachment {
  kind: "file" | "image";
  name: string;
}

export interface ImAvatarInfo {
  crop?: PortraitCrop | null;
  name: string;
  path?: string;
}

export type ImTimelineItem =
  | {
      id: string;
      label: string;
      timestamp: number;
      type: "timestamp";
    }
  | {
      createdAt?: number;
      id: string;
      record: ImCallRecordData;
      type: "call_record";
    }
  | {
      attachments: ImMessageAttachment[];
      avatar: ImAvatarInfo;
      body: string;
      createdAt?: number;
      id: string;
      isGroupedWithPrev: boolean;
      isOptimistic?: boolean;
      localTime: string;
      messageType?: "text" | "voice";
      role: "user" | "assistant" | "system";
      segments?: readonly ImMessageSegment[];
      senderName: string;
      seq?: number;
      type: "message";
      voiceDurationMs?: number;
      voiceId?: string;
      voiceRead?: boolean;
      voiceUrl?: string;
    };
