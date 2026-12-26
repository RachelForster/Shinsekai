import type {
  MouthPose,
  SpriteMouthCorrection,
  SpriteMouthManual,
  SpriteMouthManifest,
} from "../../assets/spriteMouth";
import type { SpriteTransitionMedia as SpriteTransitionAsset } from "../../assets/spriteTransition";

export interface SpritePromptPair {
  prompt: string;
  tagging: string;
}

export interface CharacterSpritePlanInput {
  name: string;
  setting: string;
  count: number;
  requirements: string;
  referenceImage?: string;
}

export type H3SpriteResolution = "workflow" | "hd" | "native";

export interface SpriteMatting {
  method: "ai" | "chroma";
  alphaMatting: boolean;
  model?: "toonout" | "isnet-anime";
  requestedModel?: "toonout" | "isnet-anime";
  device?: "cuda" | "cpu";
  fallbackReason?: string;
  screenColor?: [number, number, number];
  reason?: string;
}

export interface SpriteMattingOptions {
  mattingModel?: "toonout" | "isnet-anime";
  autoScreen?: boolean;
  alphaMatting?: boolean;
}

export interface GeneratedCharacterSprite extends SpritePromptPair {
  name: string;
  path: string;
  taskId: string;
  videoPath?: string;
  frameTime?: number;
  originalPath?: string;
  backgroundRemoved?: boolean;
  backgroundRemovalError?: string;
  mouthSyncManifest?: string;
  mouthSyncError?: string;
  animation?: boolean;
  alphaVerified?: boolean;
  h3Resolution?: H3SpriteResolution;
  frameCount?: number;
  duration?: number;
  playbackSpeed?: number;
  matting?: SpriteMatting;
}

export interface CharacterSpriteAnimationInput extends SpriteMattingOptions {
  name: string;
  referenceImage: string;
  tagging: string;
  breathing: boolean;
  blinking: boolean;
  breeze: boolean;
  loop: boolean;
  motion: string;
  playbackSpeed?: number;
  h3Resolution?: H3SpriteResolution;
  customPrompt?: string;
}

export interface SpriteMouthSetup {
  pythonPath: string;
  version: number[];
  missing: string[];
  compatible: boolean;
  runtimeReady: boolean;
  device: "auto" | "cpu" | "cuda";
  modelDirectory: string;
  modelsReady: boolean;
  models: { id: string; ready: boolean; size: number }[];
}

export interface SpriteMouthInput {
  name: string;
  spritePath: string;
  frameCount?: 5 | 22 | 39;
  includeBlink?: boolean;
  speechVideo?: string;
  regenerate?: boolean;
  retryTaskId?: string;
  manual?: SpriteMouthManual | null;
  selectedFrames?: Record<MouthPose, number>;
  correction?: SpriteMouthCorrection;
}

export type SpriteEyeFrames = Partial<Record<MouthPose, number>>;

export interface GeneratedSpriteMouth {
  speechFps?: number;
  correction?: SpriteMouthCorrection;
  name?: string;
  spritePath?: string;
  sourceFingerprint?: string;
  taskId?: string;
  ready: boolean;
  calibrationNeeded?: boolean;
  message?: string;
  manifestPath?: string;
  profile?: SpriteMouthManifest;
  reference?: string;
  speechVideo?: string;
  frames?: { index: number; path: string; time?: number }[];
  selectedFrames?: Record<MouthPose, number>;
  eyeFrames?: SpriteEyeFrames;
  manual?: SpriteMouthManual | null;
  suggestedManual?: SpriteMouthManual;
  cached?: boolean;
}

export interface SpriteTransition {
  frame_count?: number;
  h3_resolution?: H3SpriteResolution;
  from_path: string;
  to_path: string;
  path: string;
  from_fingerprint: string;
  to_fingerprint: string;
}

export type SpriteTransitionMedia = SpriteTransitionAsset;

export interface SpriteTransitionInput extends SpriteMattingOptions {
  name: string;
  fromPath: string;
  toPath: string;
  regenerate?: boolean;
  retryTaskId?: string;
  h3Resolution?: H3SpriteResolution;
}

export interface SpriteTransitionRecommendation {
  fromPath: string;
  toPath: string;
  count: number;
  /** Share of all reconstructed changes, used for generation priority. */
  probability: number;
  conditionalProbability: number;
  existing: boolean;
}

export interface SpriteTransitionAnalysis {
  name: string;
  spritePaths: string[];
  basis: "instructions" | "inferred";
  dialogCount: number;
  dialogLimit: number;
  conversationCount: number;
  mappedDialogCount: number;
  inferredDialogCount: number;
  transitionCount: number;
  items: SpriteTransitionRecommendation[];
}

export interface GeneratedSpriteTransition extends SpriteTransitionInput {
  videoPath?: string;
  matting?: SpriteMatting;
  requestedFrames?: number;
  taskId: string;
  path: string;
  alphaVerified: boolean;
  frameCount?: number;
  cached?: boolean;
  backgroundRemovalError?: string;
}
