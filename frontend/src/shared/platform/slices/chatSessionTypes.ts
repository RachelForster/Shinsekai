import type { ChatBehaviorChoiceOption, ChatBehaviorState, PluginBehaviorEvent } from "./behaviorTypes";
import type { PlayerPortrait } from "./characterTypes";
import type { ChatHistoryEntry, ChatReplayProgress, ChatSprite, ChatStat } from "./chatReplayTypes";
import type { NovelCastBindingInput, NovelNameMode } from "./novelTypes";
import type { PerceptionRuntimeState } from "./perceptionTypes";
import type { PluginPagePresentation } from "./pluginTypes";
import type { RuntimeDependencyError, TaskSnapshot } from "./taskTypes";
import type {
  CharacterPromptMode,
  DialogOutputFormatId,
  InitialOutfitValue,
  MediaSelectionMode,
  MemoryMode,
  PlayerCharacterOptions,
  TemplateLaunchSession,
} from "./workspaceTypes";

export interface CharacterOutfitState {
  characterName: string;
  activeGroup: string;
  locked: boolean;
  updatedAtMs?: number;
}

export interface CharacterOutfitCatalogEntry {
  groups: string[];
  defaultGroup: string;
  fallbackToDefaultGroup: boolean;
}

export interface ConversationSummary {
  id: string;
  sessionId?: string;
  title: string;
  characters: string[];
  preview: string;
  updatedAt: number;
  kind: "normal" | "story" | "novel";
  storyPath: string;
  novelDocId?: string;
  behaviorId?: string;
  castEntries?: NovelCastBindingInput[];
  novelNameMode?: NovelNameMode | "";
  historyPath: string;
  hasSettings: boolean;
  requiresCharacterSelection?: boolean;
  memoryMode?: MemoryMode;
  autoOutfitSwitch?: boolean;
  outfits?: Record<string, CharacterOutfitState>;
}

export interface ChatLaunchPayload extends PlayerCharacterOptions {
  storyPath?: string;
  behaviorId?: string;
  behaviorConfig?: Record<string, unknown>;
  novelDocId?: string;
  nameMode?: NovelNameMode;
  casting?: Record<string, unknown>;
  castEntries?: NovelCastBindingInput[];
  characterPromptMode?: CharacterPromptMode;
  outputFormat?: DialogOutputFormatId;
  primaryCharacters?: string[];
  maxDialogItems?: number;
  maxSpeechChars?: number;
  useChoice?: boolean;
  useCot?: boolean;
  useEffect?: boolean;
  useNarration?: boolean;
  useStat?: boolean;
  useTranslation?: boolean;
  voiceLanguage?: string;
  conversationTitle?: string;
  editorSession?: TemplateLaunchSession;
  backgroundName: string;
  backgroundNames?: string[];
  characters: string[];
  enableMobileAccess?: boolean;
  effectNames?: string[];
  historyPath: string;
  initSpritePath?: string;
  showInitialSprite?: boolean;
  mediaSelectionMode?: MediaSelectionMode;
  memoryMode?: MemoryMode;
  autoOutfitSwitch?: boolean;
  initialOutfits?: Record<string, InitialOutfitValue>;
  resetHistory?: boolean;
  roomId?: string;
  scenario?: string;
  system?: string;
  templateName?: string;
  templateId: string;
  useCg?: boolean;
}

/** Explicit device preferences override persisted values when restoring a chat. */
export type ChatResumeOverrides = Pick<ChatLaunchPayload, "enableMobileAccess">;

/** What a stage busy message is about; drives its accent and icon, never its text. */
export type ChatBusyKind = "reply" | "voice" | "media" | "tool" | "system" | "error";

/** Stage notifications are either neutral system notices or error notices. */
export type ChatNotificationKind = "system" | "error";

export type ChatRuntimeStatus =
  | "idle"
  | "listening"
  | "generating"
  | "streaming"
  | "speaking"
  | "paused"
  | "replaying"
  | "error";

export interface ChatRuntimeProcessState {
  chatProcessRunning: boolean;
  chatRuntimeClosing: boolean;
  state: "idle" | "running" | "closing";
}

export interface ChatTurnOptions {
  batchEnabled: boolean;
  batchIdleSeconds: number;
  interruptEnabled: boolean;
}

export interface ChatTurnState {
  enabled: boolean;
  pendingCount: number;
  pendingMessages?: string[];
  remainingSeconds: number | null;
  scheduled: boolean;
  typing: boolean;
}

export interface ChatToolConfirmation {
  confirmationId: string;
  detail?: string;
  risk: "high" | "medium";
  toolName: string;
}

export interface ChatStoryOption {
  enabled: boolean;
  expectedNodeId: string;
  expectedRevision: number;
  id: string;
  label: string;
  lockedReason?: string | null;
  source: "story";
}

export type ChatOption = string | ChatStoryOption | ChatBehaviorChoiceOption;

export interface ChatStoryState {
  activeCast: Array<{ id: string; roles: string[] }>;
  background?: string | null;
  castRevision: number;
  currentNodeId: string;
  currentNodeTitle: string;
  currentNodeType?: string;
  ending?: { id: string; title: string } | null;
  lastEvent?: { payload: Record<string, unknown>; revision?: number; type: string };
  objectives: unknown[];
  maxRounds?: number | null;
  nodeTurnCount?: number;
  options: ChatStoryOption[];
  revision: number;
  storyId: string;
  storyVersion: number;
  unlockedNotifications: Array<{ id: string; kind: string }>;
  visibleVariables: Array<{
    id: string;
    maximum?: number | null;
    minimum?: number | null;
    type: string;
    value: unknown;
  }>;
}

export interface ChatSnapshotOptions {
  /** Only pages with an audio player should claim a polling renderer. Defaults to true. */
  claimRenderer?: boolean;
}

export interface ChatCloseOptions {
  /** Reject the close if the active session has changed. */
  expectedSessionId?: string;
}

export interface ChatSpriteReactionSnapshot {
  characterName: string;
  text: string;
  durationMs: number;
  expiresAt?: number;
  seq: number;
}

export interface ChatBackgroundTransitionSnapshot {
  durationMs?: number;
  effect: string;
  expiresAt?: number;
  seq: number;
}

export interface ChatSpriteMotionSnapshot {
  durationMs: number;
  expiresAt?: number;
  motion: string;
  seq: number;
}

export interface MobileAccessInfo {
  enabled: true;
  host: string;
  httpPort: number;
  qrCodeDataUrl: string;
  url: string;
  websocketPort: number;
  websocketUrl: string;
}

export interface ChatSnapshot {
  memoryMode?: MemoryMode;
  autoOutfitSwitch?: boolean;
  outfits?: Record<string, CharacterOutfitState>;
  outfitCatalog?: Record<string, CharacterOutfitCatalogEntry>;
  voiceArchiveEnabled?: boolean;
  playerPortrait?: PlayerPortrait | null;
  perception?: PerceptionRuntimeState | null;
  behavior?: ChatBehaviorState | null;
  spriteReaction?: ChatSpriteReactionSnapshot | null;
  activePlayback?: {
    characterName: string;
    playbackId: string;
    rendererId?: string;
    seq: number;
    url: string;
    volume: number;
  } | null;
  asrAudioSource?: "client" | "local";
  asrEnabled?: boolean;
  asrLoading?: boolean;
  asrOwnerRendererId?: string;
  asrRunning?: boolean;
  backgroundPath?: string;
  backgroundTransition?: ChatBackgroundTransitionSnapshot | null;
  bgmPath?: string;
  busyDurationSeconds?: number;
  busyKind?: ChatBusyKind | "";
  busyText?: string;
  characterName?: string;
  cgPath?: string;
  chatProcessRunning?: boolean;
  chatRuntimeClosing?: boolean;
  dialogErrorCode?: string;
  dialogErrorParams?: Record<string, string | number>;
  dialogHtml?: string;
  dialogMessageKey?: string;
  dialogMessageParams?: Record<string, string | number>;
  dialogText: string;
  /** 后端已折叠进该 snapshot 的最新事件 seq，用于重连恢复幂等处理。 */
  eventSeq?: number;
  /** Server wall-clock time when this snapshot was prepared for delivery. */
  serverTimeMs?: number;
  effectImage?: {
    durationMs: number;
    expiresAt: number;
    label: string;
    seq: number;
    url: string;
  } | null;
  ambientEffects?: Array<{
    audioUrl?: string;
    key: string;
    layer: "back" | "front";
    seq: number;
    url: string;
  }>;
  historyEntries?: ChatHistoryEntry[];
  historyPath?: string;
  inputDraft: string;
  initTask?: TaskSnapshot;
  isSystemDialog?: boolean;
  loopingEffects?: Array<{
    key: string;
    seq: number;
    url: string;
  }>;
  mobileAccess?: MobileAccessInfo;
  numericInfo?: string;
  notificationMessageKey?: string;
  notificationMessageParams?: Record<string, string | number>;
  notificationText?: string;
  options: ChatOption[];
  perceptionCaptureRequestSeq?: number | null;
  pluginBehaviorEvents?: PluginBehaviorEvent[];
  pluginPagePresentations?: PluginPagePresentation[];
  runtimeDependencyError?: RuntimeDependencyError;
  runtimeMode?: "native" | "react";
  sessionClosedReason?: string;
  sessionId?: string;
  spriteMotions?: Record<string, ChatSpriteMotionSnapshot>;
  sprites: ChatSprite[];
  story?: ChatStoryState;
  storyAck?: Record<string, unknown>;
  stats?: ChatStat[];
  status: ChatRuntimeStatus;
  replay?: ChatReplayProgress | null;
  replaySelectedIndex?: number | null;
  statusMessage?: string;
  systemMessageText?: string;
  toolConfirmation?: ChatToolConfirmation | null;
  turnOptions?: ChatTurnOptions;
  turnState?: ChatTurnState;
  userDisplayName?: string;
  voiceLanguage?: string;
  wsUrl?: string;
}

export type ChatPresentation = Partial<
  Pick<
    ChatSnapshot,
    | "ambientEffects"
    | "backgroundPath"
    | "bgmPath"
    | "cgPath"
    | "sprites"
    | "stats"
    | "characterName"
    | "dialogErrorCode"
    | "dialogErrorParams"
    | "dialogHtml"
    | "dialogMessageKey"
    | "dialogMessageParams"
    | "dialogText"
    | "isSystemDialog"
    | "options"
    | "systemMessageText"
    | "playerPortrait"
  >
>;

export interface ChatCommandResult extends ChatSnapshot {
  clipboardText?: string;
  downloadUrl?: string;
  openedPath?: string;
  queued?: boolean;
}
