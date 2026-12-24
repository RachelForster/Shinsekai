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

export interface CharacterVoiceReferencesPlatform {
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
