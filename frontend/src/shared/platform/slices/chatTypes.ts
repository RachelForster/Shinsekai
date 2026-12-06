import type { ChatThemePayload } from "../../theme/chatChromeTheme";
import type {
  ChatThemeAssetEntry,
  ChatThemeExportResult,
  ChatThemeManifest,
  ChatThemeSummary,
  GenerateChatThemeInput,
  GenerateChatThemeResult,
  SaveChatThemeInput,
} from "../../theme/chatTheme";
import type { StoryDocument, StoryEditInput, StorySuggestion, StorySuggestionInput } from "../storyEditorTypes";
import type { StoryGenerationPreview } from "../storyPreviewTypes";
import type { ChatBehaviorChoiceOption, ChatBehaviorState, PluginBehaviorEvent } from "./behaviorTypes";
import type { PlayerPortrait, PortraitCrop, SpriteTransitionMedia } from "./characterTypes";
import type { PerceptionRuntimeState } from "./perceptionTypes";
import type { PluginPagePresentation } from "./pluginTypes";
import type { NovelCastBindingInput, NovelNameMode } from "./novelTypes";
import type { StoryGenerationInput, StoryGenerationStage, StoryGenerationTask, StoryLibraryEntry } from "./storyTypes";
import type { RuntimeDependencyError, TaskProgressOptions, TaskSnapshot } from "./taskTypes";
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

export interface ChatSprite {
  mouthSync?: string;
  portraitCrop?: PortraitCrop;
  transitions?: SpriteTransitionMedia[];
  /** Producer-owned identity, independent of display labels, expression URLs and snapshot IDs. */
  identityKey?: string;
  id: string;
  label: string;
  path: string;
  scale?: number;
  slot?: number;
  x?: number;
  y?: number;
  avatarType: string;
  modelUrl: string;
}

export type ChatHistoryRole = "assistant" | "options" | "system" | "user";

export interface ChatHistoryEntry {
  dialogId?: string;
  createdAt?: number;
  id: string;
  revertUserIndex?: number;
  role: ChatHistoryRole;
  text: string;
  voiceId?: string;
}

export type ChatStatIcon = "clock" | "coins" | "gauge" | "heart" | "shield" | "sparkles" | "star" | "target" | "zap";

export interface ChatStat {
  icon: ChatStatIcon;
  label: string;
  max?: number;
  value: number;
}

export interface ChatReplayEntry extends ChatHistoryEntry {
  options?: string[];
  selectedIndex?: number | null;
  voiceVolume?: number;
  key: string;
  position: number;
  speaker: string;
  body: string;
  canGenerate: boolean;
  voiceUrls: string[];
  voiceSource: string;
  voiceLabel: string;
  frame?: { backgroundPath: string; bgmPath: string; cgPath: string; sprites: ChatSprite[]; stats: ChatStat[] } | null;
}

export interface ChatReplaySnapshot {
  historyCount: number;
  id: string;
  sessionId: string;
  branchId: string;
  branchLabel: string;
  entries: ChatReplayEntry[];
}

export type ChatReplayVoice = Pick<ChatReplayEntry, "voiceUrls" | "voiceSource" | "voiceLabel">;

export interface ChatReplayProgress {
  voiceSource?: string;
  voiceLabel?: string;
  input?: {
    phase: "typing" | "submitting";
    text: string;
    durationMs: number;
    epoch: number;
  };
  id: string;
  index: number;
  total: number;
  paused: boolean;
  ended: boolean;
  waiting: boolean;
  error: string;
}

export interface ChatReplayControl {
  action: "pause" | "play" | "seek" | "skip-voice" | "retry";
  index?: number;
  playing?: boolean;
}

export type ChatVnExportFormat = "zip" | "directory";

export interface ChatVnExportAnchor {
  id: string;
  role: string;
  dialogId?: string;
  text: string;
}

export interface ChatVnExportSpriteFraming {
  heightRatio: number;
  verticalPosition: number;
}

export interface ChatVnExportSpriteLayout {
  spriteScales?: Record<string, number>;
  spriteFramings?: Record<string, ChatVnExportSpriteFraming>;
  spriteOffsetX?: number;
  spriteOffsetY?: number;
}

export interface ChatVnExportInput {
  conversationId?: string;
  startEntryId?: string;
  endEntryId?: string;
  selectedEntryIds?: string[];
  expectedSessionId?: string;
  selectedEntryAnchors?: ChatVnExportAnchor[];
  title?: string;
  subtitle?: string;
  outputFormat: ChatVnExportFormat;
  outputDir?: string;
  includeVoices?: boolean;
  transcodeMp3?: boolean;
  includeBgm?: boolean;
  includeAmbient?: boolean;
  userDisplayName?: string;
  openFolder?: boolean;
  spriteLayout?: ChatVnExportSpriteLayout;
}

export interface ChatVnExportResult {
  path: string;
  format: ChatVnExportFormat;
  entryCount: number;
  assetCount: number;
  voiceCount: number;
  transcodedVoiceCount: number;
  skippedNonStaticSprites: number;
  totalBytes: number;
  indexHtmlBytes: number;
  warnings: string[];
  downloadUrl?: string;
  folderOpened?: boolean;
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
  notificationText?: string;
  options: ChatOption[];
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

export type ChatTransportState = "connected" | "connecting" | "polling" | "reconnecting";
export type ChatTransportMode = "snapshot" | "websocket";

export interface ChatAttachmentInput {
  kind: "file" | "image";
  name: string;
  path: string;
}

export interface ChatSendPayload {
  attachments: ChatAttachmentInput[];
  text: string;
}

export interface ChatCommand {
  cmdId?: string;
  payload?: unknown;
  type:
    | "audio-playback-signal"
    | "behavior-command"
    | "set-voice-archive"
    | "save-history-voice"
    | "cancel-input-batch"
    | "change-voice-language"
    | "chat-input-state"
    | "clear-history"
    | "copy-history"
    | "dialog-advance"
    | "dismiss-cg"
    | "dismiss-plugin-page"
    | "flush-input-batch"
    | "open-history"
    | "pause-asr"
    | "begin-asr-hold"
    | "finish-asr-hold"
    | "cancel-asr-hold"
    | "revert-history"
    | "resume-asr"
    | "reroll"
    | "send-message"
    | "set-auto-outfit-switch"
    | "set-character-outfit"
    | "set-memory-mode"
    | "skip-speech"
    | "submit-option"
    | "update-turn-options";
}

export type ChatRealtimeCommandType =
  | Exclude<ChatCommand["type"], "copy-history" | "dismiss-cg" | "dismiss-plugin-page" | "open-history">
  | "revert-history";

/** 上行命令（React→server，WebSocket），沿用并扩展 ChatCommand。 */
export interface ChatUpstreamCommand {
  /** 客户端生成，用于 ack 关联。 */
  cmdId: string;
  payload?: unknown;
  type: ChatRealtimeCommandType;
}

interface ChatEventBase {
  v: 1;
  /** 单调递增，用于缺口检测 + 重连重放。 */
  seq: number;
  /** epoch 毫秒。 */
  ts: number;
}

export type ChatStageEvent =
  | (ChatEventBase & PlayerPortrait & { type: "player.portrait.show" })
  | (ChatEventBase & { type: "snapshot"; snapshot: ChatSnapshot })
  | (ChatEventBase & {
      type: "chat.init.progress" | "chat.init.completed" | "chat.init.failed" | "chat.init.cancelled";
      task: TaskSnapshot;
    })
  | (ChatEventBase & { type: "transport.state"; state: ChatTransportState; transport: ChatTransportMode })
  | (ChatEventBase & {
      type: "cmd.ack";
      cmdId: string;
      commandType: ChatRealtimeCommandType;
      error?: string;
      ok: boolean;
    })
  | (ChatEventBase & {
      type: "dialog.end";
      speaker: string;
      color: string;
      isSystem: boolean;
      fullHtml: string;
      animate?: boolean;
      messageKey?: string;
      messageParams?: Record<string, string | number>;
      errorCode?: string;
      errorParams?: Record<string, string | number>;
    })
  | (ChatEventBase & { type: "user.display_name.change"; name: string })
  | (ChatEventBase & { type: "history.replace"; entries: ChatHistoryEntry[]; voiceArchiveEnabled?: boolean })
  | (ChatEventBase & { type: "chat.turn.state"; state: ChatTurnState; options?: ChatTurnOptions })
  | (ChatEventBase & PluginPagePresentation & { type: "plugin.page.present" })
  | (ChatEventBase & { type: "plugin.page.dismiss"; pluginId: string; presentationId: string })
  | (ChatEventBase & {
      type: "plugin.behavior.event";
      pluginId: string;
      eventType: string;
      payload: Record<string, unknown>;
    })
  | (ChatEventBase & {
      type: "sprite.show";
      mouthSync?: string;
      portraitCrop?: PortraitCrop;
      transitions?: SpriteTransitionMedia[];
      identityKey?: string;
      characterName: string;
      url: string;
      scale: number;
      slot?: number;
      x?: number;
      y?: number;
      avatarType: string;
      modelUrl: string;
    })
  | (ChatEventBase & { type: "sprite.remove"; characterName: string })
  | (ChatEventBase & { type: "sprite.motion"; characterName: string; motion: string; durationMs?: number })
  | (ChatEventBase & { type: "background.change"; url: string; transition?: string; transitionDurationMs?: number })
  | (ChatEventBase & { type: "bgm.change"; url: string })
  | (ChatEventBase & { type: "cg.show"; url: string })
  | (ChatEventBase & { type: "cg.hide" })
  | (ChatEventBase & { type: "options.show"; options: ChatOption[]; selectedIndex?: number | null })
  | (ChatEventBase & { type: "replay.state"; replay: ChatReplayProgress | null })
  | (ChatEventBase & { type: "presentation.restore"; presentation: ChatPresentation })
  | (ChatEventBase & { type: "options.clear" })
  | (ChatEventBase & { type: "behavior.state.replace"; behavior: ChatBehaviorState | null })
  | (ChatEventBase & { type: "story.state.replace"; story: ChatStoryState })
  | (ChatEventBase & {
      type: "story.node.entered" | "story.node.unlocked" | "story.cast.replace" | "story.ending.reached";
      payload: Record<string, unknown>;
      revision: number;
    })
  | (ChatEventBase & {
      type: "tool.confirmation.show";
      confirmationId: string;
      detail?: string;
      risk: "high" | "medium";
      toolName: string;
    })
  | (ChatEventBase & { type: "tool.confirmation.clear"; confirmationId: string })
  | (ChatEventBase & { type: "numeric.update"; html: string })
  | (ChatEventBase & { type: "stats.update"; stats: ChatStat[] })
  | (ChatEventBase & { type: "busy.show"; text: string; durationSeconds: number })
  | (ChatEventBase & { type: "busy.hide" })
  | (ChatEventBase & { type: "notification.change"; text: string })
  | (ChatEventBase & { type: "status.change"; status: ChatRuntimeStatus })
  | (ChatEventBase & {
      type: "tts.play";
      url: string;
      characterName: string;
      playbackId?: string;
      rendererId?: string;
      volume?: number;
    })
  | (ChatEventBase & { type: "tts.skip"; playbackId?: string })
  | (ChatEventBase & { type: "effect.play"; url: string })
  | (ChatEventBase & { type: "effect.image.show"; durationMs: number; label: string; url: string })
  | (ChatEventBase & { type: "effect.loop.start"; key: string; url: string })
  | (ChatEventBase & { type: "effect.loop.stop"; key: string })
  | (ChatEventBase & { type: "effect.loop.stop-all" })
  | (ChatEventBase & { type: "ambient.start"; audioUrl?: string; key: string; layer: "back" | "front"; url: string })
  | (ChatEventBase & { type: "ambient.layer"; audioUrl?: string; key: string; layer: "back" | "front" })
  | (ChatEventBase & { type: "ambient.stop"; key: string })
  | (ChatEventBase & { type: "ambient.stop-all" })
  | (ChatEventBase & { type: "asr.partial"; text: string })
  | (ChatEventBase & { type: "asr.final"; text: string })
  | (ChatEventBase & {
      type: "asr.state";
      audioSource?: "client" | "local";
      enabled?: boolean;
      loading?: boolean;
      ownerRendererId?: string;
      running: boolean;
    })
  | (ChatEventBase & { type: "perception.state"; perception: PerceptionRuntimeState })
  | (ChatEventBase & { type: "memory.mode"; memoryMode: MemoryMode })
  | (ChatEventBase & {
      type: "outfit.state";
      outfits: Record<string, CharacterOutfitState>;
      outfitCatalog: Record<string, CharacterOutfitCatalogEntry>;
      autoOutfitSwitch: boolean;
    })
  | (ChatEventBase & { type: "sprite.reaction"; characterName: string; text: string; durationMs: number })
  | (ChatEventBase & { type: "perception.capture_request"; reason?: string })
  | (ChatEventBase & { type: "reply.finished" })
  | (ChatEventBase & { type: "session.closed"; reason: string });

export interface ChatPlatform {
  getCurrentConversation: () => Promise<ConversationSummary | null>;
  reconfigureConversation: (
    id: string,
    payload: ChatLaunchPayload,
    options?: TaskProgressOptions<ChatSnapshot>,
  ) => Promise<ChatSnapshot>;
  listConversations: () => Promise<ConversationSummary[]>;
  prepareConversation: (id: string) => Promise<ChatLaunchPayload>;
  renameConversation: (id: string, title: string) => Promise<ConversationSummary>;
  updateConversationSettings: (
    id: string,
    input: { memoryMode?: MemoryMode; autoOutfitSwitch?: boolean },
  ) => Promise<ConversationSummary>;
  deleteConversation: (id: string) => Promise<void>;
  close: (options?: ChatCloseOptions) => Promise<ChatSnapshot>;
  command: (command: ChatCommand) => Promise<ChatCommandResult>;
  getHistory: () => Promise<ChatHistoryEntry[]>;
  getHistoryVoice: (voiceId: string) => Promise<string[]>;
  prepareReplay: () => Promise<ChatReplaySnapshot>;
  getReplay: (id: string) => Promise<{ snapshot: ChatReplaySnapshot; generate: boolean }>;
  startReplay: (id: string, startKey: string, endKey: string, generate: boolean) => Promise<void>;
  generateReplayVoice: (id: string, key: string, signal?: AbortSignal) => Promise<ChatReplayVoice>;
  cancelReplay: (id: string) => Promise<void>;
  controlReplay: (id: string, control: ChatReplayControl) => Promise<void>;
  exportPlayableVn: (input: ChatVnExportInput) => Promise<ChatVnExportResult>;
  getRuntimeStatus: () => Promise<ChatRuntimeProcessState>;
  getSnapshot: (options?: ChatSnapshotOptions) => Promise<ChatSnapshot>;
  getTheme: () => Promise<ChatThemePayload>;
  launch: (payload: ChatLaunchPayload, options?: TaskProgressOptions<ChatSnapshot>) => Promise<ChatSnapshot>;
  resumeLast: (options?: TaskProgressOptions<ChatSnapshot>, overrides?: ChatResumeOverrides) => Promise<ChatSnapshot>;
  subscribe: (listener: (snapshot: ChatSnapshot) => void) => () => void;
  listThemes: () => Promise<ChatThemeSummary[]>;
  getThemeManifest: (id: string) => Promise<ChatThemeManifest>;
  getActiveThemeId: () => Promise<string>;
  setActiveThemeId: (id: string) => Promise<void>;
  /** 上传一个主题 .zip 安装（multipart）；返回安装后的概要。 */
  uploadTheme: (file: File) => Promise<ChatThemeSummary>;
  /** 上传聊天图片附件（multipart）；复制进允许目录后返回可直接发送的暂存附件。 */
  uploadAttachments: (files: File[]) => Promise<{ attachments: ChatAttachmentInput[] }>;
  /** 创建或更新用户主题，同时保留主题目录中的资源文件。 */
  saveTheme: (input: SaveChatThemeInput) => Promise<ChatThemeSummary>;
  /** 删除一个用户主题。 */
  deleteTheme: (id: string) => Promise<void>;
  /** 列出主题目录内可用静态素材。 */
  listThemeAssets: (id: string) => Promise<ChatThemeAssetEntry[]>;
  /** 上传静态素材到指定用户主题目录。 */
  uploadThemeAsset: (id: string, file: File, targetPath?: string) => Promise<ChatThemeAssetEntry>;
  /** 删除指定用户主题目录内的静态素材。 */
  deleteThemeAsset: (id: string, path: string) => Promise<void>;
  /** 打包并生成主题下载链接。 */
  exportTheme: (id: string) => Promise<ChatThemeExportResult>;
  /** 调用已配置的 LLM 生成或微调聊天主题样式方案。 */
  generateTheme: (input: GenerateChatThemeInput) => Promise<GenerateChatThemeResult>;
  sendAudioChunk?: (pcmInt16: ArrayBuffer) => boolean;
  subscribeEvents: (listener: (event: ChatStageEvent) => void) => () => void;
}

export interface StoryPlatform {
  readDocument: (storyPath: string) => Promise<StoryDocument>;
  saveDocument: (input: StoryEditInput) => Promise<StoryDocument>;
  suggestGraph: (input: StorySuggestionInput) => Promise<StorySuggestion>;
  list: () => Promise<StoryLibraryEntry[]>;
  delete: (storyPath: string) => Promise<void>;
  prepareLaunch: (storyPath: string, historyPath?: string) => Promise<ChatLaunchPayload>;
  getPreview: (id: string) => Promise<StoryGenerationPreview>;
  startSession: (storyPath: string) => Promise<ChatSnapshot>;
  cancelGeneration: (id: string) => Promise<StoryGenerationTask>;
  getGeneration: (id: string) => Promise<StoryGenerationTask>;
  regenerateGeneration: (
    id: string,
    stage: StoryGenerationStage,
    options?: TaskProgressOptions<StoryGenerationTask>,
  ) => Promise<StoryGenerationTask>;
  resumeGeneration: (id: string, options?: TaskProgressOptions<StoryGenerationTask>) => Promise<StoryGenerationTask>;
  startGeneration: (
    input: StoryGenerationInput,
    options?: TaskProgressOptions<StoryGenerationTask>,
  ) => Promise<StoryGenerationTask>;
}
