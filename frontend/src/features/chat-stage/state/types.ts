import type {
  ChatAttachmentInput,
  ChatBehaviorState,
  ChatBusyKind,
  ChatHistoryEntry,
  ChatNotificationKind,
  ChatOption,
  ChatRuntimeStatus,
  ChatSnapshot,
  ChatSprite,
  ChatStat,
  ChatStageEvent,
  ChatStoryState,
  ChatToolConfirmation,
  ChatTurnOptions,
  ChatTurnState,
  ChatTransportMode,
  ChatTransportState,
  PerceptionRuntimeState,
} from "../../../shared/platform/types";

export interface ChatStageLayers {
  background: boolean;
  busy: boolean;
  cg: boolean;
  dialog: boolean;
  input: boolean;
  notification: boolean;
  options: boolean;
  sprites: boolean;
  toolbar: boolean;
}

export interface ChatStageSprite extends ChatSprite {
  characterName?: string;
  applyMode?: "play" | "restore";
  stateSequence?: number;
}

export type ChatAudioCommand =
  | {
      kind: "voice-play";
      characterName?: string;
      playbackId: string;
      rendererId?: string;
      seq: number;
      url: string;
      volume: number;
    }
  | { kind: "voice-stop"; playbackId: string; seq: number }
  | { kind: "voice-prefetch"; seq: number; url: string }
  | { kind: "effect-play"; seq: number; url: string }
  | { key: string; kind: "effect-loop-start"; seq: number; url: string }
  | { key: string; kind: "effect-loop-stop"; seq: number }
  | { kind: "effect-loop-stop-all"; seq: number }
  | { kind: "all-stop"; seq: number };

export interface ChatStageEffectImage {
  deadline: number;
  durationMs: number;
  label: string;
  seq: number;
  url: string;
}

export interface ChatStageAmbientEffect {
  audioUrl?: string;
  key: string;
  layer: "back" | "front";
  seq: number;
  url: string;
}

export interface ChatStageSpriteReaction {
  characterName: string;
  deadline: number;
  durationMs: number;
  seq: number;
  text: string;
}

export interface ChatStageBackgroundTransition {
  effect: string;
  seq: number;
}

export interface ChatStageSpriteMotion {
  durationMs: number;
  motion: string;
  seq: number;
}

export interface PendingBehaviorCommand {
  cmdId: string;
  eventSeq: number;
  expectedStateVersion: number;
}

export interface ChatStageState extends Omit<
  ChatSnapshot,
  "sprites" | "effectImage" | "spriteReaction" | "ambientEffects" | "backgroundTransition" | "spriteMotions"
> {
  ambientEffects?: ChatStageAmbientEffect[];
  backgroundTransition?: ChatStageBackgroundTransition | null;
  effectImage?: ChatStageEffectImage | null;
  perceptionCaptureRequestSeq?: number;
  pendingBehaviorCommand?: PendingBehaviorCommand;
  spriteMotions: Record<string, ChatStageSpriteMotion>;
  spriteReaction?: ChatStageSpriteReaction | null;
  audioCommands: ChatAudioCommand[];
  asrTranscript?: string;
  busyDurationSeconds?: number;
  busyKind?: ChatBusyKind | "";
  busyText?: string;
  cgPath?: string;
  dialogHtml?: string;
  error?: string;
  eventSeq: number;
  layers: ChatStageLayers;
  inputAttachments: ChatAttachmentInput[];
  notificationMessageKey?: string;
  notificationMessageParams?: Record<string, string | number>;
  notificationText?: string;
  optimisticSubmission?: {
    attachmentsEditedAfterSubmission: boolean;
    draftEditedAfterSubmission: boolean;
    eventSeq: number;
    previous: {
      characterName?: string;
      dialogErrorCode?: string;
      dialogErrorParams?: Record<string, string | number>;
      dialogHtml?: string;
      dialogMessageKey?: string;
      dialogMessageParams?: Record<string, string | number>;
      dialogText: string;
      error?: string;
      inputDraft: string;
      inputAttachments: ChatAttachmentInput[];
      notificationMessageKey?: string;
      notificationMessageParams?: Record<string, string | number>;
      notificationText?: string;
      options: ChatOption[];
      sessionClosedReason?: string;
      status: ChatRuntimeStatus;
      statusMessage?: string;
      systemMessageText?: string;
    };
    source: "send-message" | "submit-option";
    text: string;
  };
  sessionClosedReason?: string;
  sprites: ChatStageSprite[];
  transportMode: ChatTransportMode;
  transportState: ChatTransportState;
  turnOptions: ChatTurnOptions;
  turnState: ChatTurnState;
  userDisplayName: string;
}

export interface ChatStageViewModel {
  asrAudioSource?: "client" | "local";
  asrEnabled: boolean;
  asrLoading: boolean;
  asrOwnerRendererId?: string;
  asrRunning: boolean;
  backgroundPath?: string;
  backgroundTransition?: ChatStageBackgroundTransition | null;
  behavior?: ChatBehaviorState | null;
  bgmPath?: string;
  busyKind: ChatBusyKind;
  busyText?: string;
  cgPath?: string;
  dialogCharacterName?: string;
  thinkingCharacterName?: string;
  dialogHtml?: string;
  dialogText: string;
  inputDisabled: boolean;
  inputAttachments: ChatAttachmentInput[];
  inputDraft: string;
  layers: ChatStageLayers;
  notificationKind: ChatNotificationKind;
  notificationText?: string;
  options: ChatOption[];
  perception?: PerceptionRuntimeState | null;
  spriteMotions: Record<string, ChatStageSpriteMotion>;
  spriteReaction?: ChatStageSpriteReaction | null;
  sprites: ChatStageSprite[];
  story?: ChatStoryState;
  stats: ChatStat[];
  status: ChatRuntimeStatus;
  statusText: string;
  tokenUsageText?: string;
  toolConfirmation?: ChatToolConfirmation | null;
  transportMode: ChatTransportMode;
  transportState: ChatTransportState;
  userDisplayName: string;
  voiceLanguage?: string;
  /** Stays up while frames are shared but nobody can watch them. */
  watchingNotice?: string;
}

export type ChatStageAction =
  | { type: "replaceSession"; snapshot: ChatSnapshot; receivedAt?: number }
  | { type: "event"; event: ChatStageEvent; receivedAt?: number }
  | { type: "hydrate"; snapshot: ChatSnapshot; receivedAt?: number }
  | { type: "addAttachments"; attachments: ChatAttachmentInput[] }
  | { type: "submitUserMessage"; text: string; queued?: boolean; source?: "send-message" | "submit-option" }
  | { type: "rollbackUserSubmission"; source: "send-message" | "submit-option" }
  | { type: "submitBehaviorCommand"; cmdId: string; expectedStateVersion: number }
  | { type: "clearPendingBehaviorCommand"; cmdId: string }
  | { type: "setHistoryEntries"; historyEntries: ChatHistoryEntry[] }
  | { type: "setAttachments"; attachments: ChatAttachmentInput[] }
  | { type: "setDraft"; text: string }
  | { type: "setTurnOptions"; options: ChatTurnOptions }
  | { type: "setStatus"; status: ChatRuntimeStatus }
  | { type: "dismissCg" }
  | { type: "error"; message: string };
