import type { PortraitCrop, SpriteTransitionMedia } from "./characterTypes";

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
