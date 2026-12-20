import type { Character } from "./characterTypes";
import type { TaskProgressOptions } from "./taskTypes";

export interface VoiceReference {
  id: string;
  path: string;
  emotion: string;
  trigger_tag: string;
  text: string;
  lang: string;
  duration_seconds?: number | null;
  detected_emotion?: string;
}

export interface VoiceReferenceUpdateItem {
  id: string;
  emotion?: string;
  trigger_tag?: string;
  text?: string;
  lang?: string;
}

export interface VoiceReferenceAnnotateFailure {
  id: string;
  path: string;
  message: string;
}

export interface VoiceReferenceAnnotateResult {
  character: Character;
  annotatedCount: number;
  failedCount: number;
  failures: VoiceReferenceAnnotateFailure[];
  skippedCount: number;
  llmFallbackWarning?: string;
}

export interface VoiceReferenceSmartPickResult {
  character: Character;
  pickedCount: number;
  scannedCount: number;
  eligibleCount: number;
  emotionBuckets: string[];
  llmFallbackWarning?: string;
}

export type DesignSample = { id: string; audio: string; canBind: boolean; requiresCreation?: boolean };
export type DesignTarget = { name: string; session: string };
export type DesignClip = DesignTarget & { id: string };
export interface VoiceDesignOptions {
  providers: { id: string; ready: boolean; url: string; model?: string }[];
  canTrial: boolean;
}
export interface VoiceDesignPlatform {
  options(): Promise<VoiceDesignOptions>;
  polish(input: { provider: string; description: string }, signal: AbortSignal): Promise<{ description: string }>;
  checkSlot(input: { provider: string; speakerId: string }, signal: AbortSignal): Promise<{ remaining: number }>;
  generate(
    input: DesignTarget & {
      requestId: string;
      provider: string;
      description: string;
      text: string;
      lang: string;
      model?: string;
      speakerId?: string;
      remaining?: number;
      confirmed?: boolean;
    },
    signal: AbortSignal,
  ): Promise<{ samples: DesignSample[] }>;
  bind(
    input: DesignClip & { replace: boolean; create?: boolean },
  ): Promise<{ status: "create" } | { status: "confirm" } | { status: "bound"; active: boolean }>;
  save(input: DesignClip): Promise<Character>;
  discard(input: DesignTarget & { id?: string }): Promise<unknown>;
  trial(input: DesignClip & { text: string }, signal: AbortSignal): Promise<{ audio: string }>;
}

export interface CharacterVoiceReferencesPlatform {
  voiceDesign?: VoiceDesignPlatform;
  uploadVoiceReferences: (input: { name: string; paths: string[] }) => Promise<Character>;
  updateVoiceReferences: (input: { name: string; items: VoiceReferenceUpdateItem[] }) => Promise<Character>;
  deleteVoiceReferences: (input: { name: string; ids: string[] }) => Promise<Character>;
  annotateVoiceReferences: (
    input: { name: string; ids?: string[]; overwrite?: boolean },
    options?: TaskProgressOptions<VoiceReferenceAnnotateResult>,
  ) => Promise<VoiceReferenceAnnotateResult>;
  smartPickVoiceReferences: (
    input: { name: string; folderPath: string; maxCount?: number },
    options?: TaskProgressOptions<VoiceReferenceSmartPickResult>,
  ) => Promise<VoiceReferenceSmartPickResult>;
  cancelVoiceReferenceTask?: (taskId: string) => Promise<unknown>;
}
