import type { SpriteMouthCorrection } from "../../assets/spriteMouth";
export type {
  MouthPose,
  SpriteMouthCorrection,
  SpriteMouthManual,
  SpriteMouthManifest,
} from "../../assets/spriteMouth";
import type { ImportedCharacter } from "./characterImportTypes";
import type {
  CharacterMemory,
  CharacterMemoryBatchDeleteResult,
  CharacterMemoryClarity,
  CharacterMemoryDeleteFailure,
  CharacterMemoryExportInput,
  CharacterMemoryExportResult,
  CharacterMemoryImportFilePreview,
  CharacterMemoryImportPreview,
  CharacterMemoryImportResult,
  CharacterMemoryList,
  CharacterMemoryListOptions,
  CharacterMemoryRememberOptions,
  CharacterMemorySearchInput,
  Mem0Status,
} from "./characterMemoryTypes";
import type {
  CharacterSpriteAnimationInput,
  CharacterSpritePlanInput,
  GeneratedCharacterSprite,
  GeneratedSpriteMouth,
  GeneratedSpriteTransition,
  H3SpriteResolution,
  SpriteEyeFrames,
  SpriteMatting,
  SpriteMattingOptions,
  SpriteMouthInput,
  SpriteMouthSetup,
  SpritePromptPair,
  SpriteTransition,
  SpriteTransitionAnalysis,
  SpriteTransitionInput,
  SpriteTransitionMedia,
  SpriteTransitionRecommendation,
} from "./characterSpriteMediaTypes";
import type { CharacterVoiceReferencesPlatform, VoiceReference } from "./characterVoiceTypes";
import type { ImageAutoLabelResult, TaskProgressOptions } from "./taskTypes";

export type * from "./characterImportTypes";
export type * from "./characterMemoryTypes";
export type * from "./characterSpriteMediaTypes";
export type * from "./characterVoiceTypes";

export interface RelationNode {
  key: string;
}

export interface RelationEdge {
  source: string;
  target: string;
  temperature: number;
  content: string;
}

export interface RelationGraph {
  nodes: RelationNode[];
  edges: RelationEdge[];
}

export interface CharacterRelationGraph extends RelationGraph {
  owner: string;
}

export type RelationRequest =
  | { op: "add_node"; node: RelationNode }
  | { op: "delete_node"; key: string }
  | { op: "upsert_edge"; edge: RelationEdge }
  | { op: "delete_edge"; source: string; target: string };

export interface PortraitCrop {
  x: number;
  y: number;
  zoom: number;
}

export interface PlayerPortrait {
  characterName: string;
  url: string;
  crop: PortraitCrop;
}

export type SpriteVoiceType = "fallback" | "preset" | "reference";

export interface Sprite {
  group?: string | null;
  mouth_sync?: string | null;
  portrait_crop?: PortraitCrop | null;
  path: string;
  voice_path?: string;
  voice_text?: string;
  voice_type?: SpriteVoiceType;
}

export interface ModelSprites {
  model_path: string;
  sprites: Sprite[];
  emotion_tags: string;
}

export interface AvatarRuntimeStatus {
  version: string;
  installed: boolean;
  download_url: string;
  license_urls: string[];
}

export interface AvatarRuntimeImport {
  source_path: string;
  accepted_license: boolean;
}

export interface Character {
  id?: string;
  sprite_groups?: string[];
  default_sprite_group?: string | null;
  fallback_to_default_group?: boolean;
  is_builtin?: boolean;
  pinned?: boolean;
  undeletable?: boolean;
  display_name?: string;
  sprite_transitions?: SpriteTransition[];
  portrait_crop?: PortraitCrop;
  portrait_sprite_index?: number;
  name: string;
  color: string;
  sprite_prefix: string;
  sprites: Sprite[];
  character_brief?: string;
  relation_graph?: RelationGraph;
  character_setting: string;
  sprite_scale: number;
  emotion_tags: string;
  /** 默认 "static"；模型格式为已注册的格式 id。 */
  avatar_type: string;
  /** 格式 id → 该格式的模型与资源；static 不在此映射中。 */
  avatars: Record<string, ModelSprites>;
  gpt_model_path?: string;
  sovits_model_path?: string;
  refer_audio_path?: string;
  prompt_text?: string;
  prompt_lang?: string;
  voice_references?: VoiceReference[];
  speech_speed: number;
  speech_volume: number;
  pronunciation_map: Record<string, string>;
}

export interface CharacterSettingResult {
  characterBrief?: string;
  characterSetting: string;
  message: string;
  ok?: boolean;
}

export interface CharacterBriefResult {
  characterBrief: string;
  message: string;
}

export interface CharacterBriefBatchResult {
  characters: Character[];
  generatedNames: string[];
}

export interface CharacterTranslateResult {
  characterSetting: string;
  emotionTags: string;
  error?: string;
  name: string;
}

export interface SaveSpriteGroupsInput {
  name: string;
  spriteGroups?: string[];
  defaultSpriteGroup?: string;
  fallbackToDefaultGroup?: boolean;
  assignments?: Record<number | string, string | null>;
  renameFrom?: string;
  renameTo?: string;
  deleteGroup?: string;
  avatarType?: string;
}

export interface AutoGroupSpritesGroupSummary {
  group: string;
  count: number;
  spriteIndices: number[];
}

export interface AutoGroupSpritesResult {
  characterName: string;
  avatarType: string;
  groups: AutoGroupSpritesGroupSummary[];
  spriteGroups: string[];
  assignments: Record<string, string>;
  changedCount: number;
  applied?: boolean;
  character?: Character | null;
}

export interface CharacterRelationPlatform {
  getRelationGraph: (owner: string) => Promise<CharacterRelationGraph>;
  applyRelationChanges: (owner: string, operations: RelationRequest[]) => Promise<CharacterRelationGraph>;
}

export interface AvatarRuntimesPlatform {
  status: (format: string) => Promise<AvatarRuntimeStatus>;
  prepare: (format: string, input: AvatarRuntimeImport) => Promise<unknown>;
  install: (format: string, input: AvatarRuntimeImport & { compiled: string }) => Promise<AvatarRuntimeStatus>;
}

export type MmdMotionPlan = {
  action: "nod" | "shake_head" | "bow" | "wave" | "smile" | "anger" | "denial" | "confusion" | "helpless" | "sadness";
  intensity: number;
  duration_frames: number;
  expression?: "smile" | "anger" | "denial" | "confusion" | "helpless" | "sadness";
};

export interface MmdMotionPreview {
  plan: MmdMotionPlan;
  setting_digest: string;
  vmd_base64: string;
}

export interface CharactersPlatform extends CharacterVoiceReferencesPlatform {
  annotateModelPreview?: (
    input: { name: string; avatarType: string; modelPath: string; file: File },
    options?: TaskProgressOptions<{ tags: string }>,
  ) => Promise<{ tags: string }>;
  cancelModelPreviewAnnotation?: (taskId: string) => Promise<unknown>;
  previewMmdMotion: (input: { name: string; model_path: string; prompt: string }) => Promise<MmdMotionPreview>;
  saveMmdMotion: (input: {
    name: string;
    model_path: string;
    plan: MmdMotionPlan;
    setting_digest?: string;
    state: unknown;
    tag: string;
  }) => Promise<Character>;
  importModel: (input: { name: string; avatar_type: string; source_path: string }) => Promise<Character>;
  importModelStates: (input: {
    name: string;
    avatar_type: string;
    model_path: string;
    source_paths: string[];
    state: unknown;
  }) => Promise<Character>;
  bootstrapModelStates: (input: {
    name: string;
    avatar_type: string;
    model_path: string;
    fallback_states?: Array<{ state: unknown; tag?: string; tag_key?: string }>;
  }) => Promise<Character>;
  deleteModelStates: (input: {
    name: string;
    avatar_type: string;
    model_path: string;
    states: { sprite_index: number; path: string }[];
  }) => Promise<Character>;
  saveModelState: (input: {
    name: string;
    avatar_type: string;
    model_path: string;
    sprite_index: number;
    path: string;
    state: unknown;
    tags: string;
  }) => Promise<Character>;
  autoLabelSprites: (
    name: string,
    options?: TaskProgressOptions<ImageAutoLabelResult>,
  ) => Promise<ImageAutoLabelResult>;
  planSprites: (
    input: CharacterSpritePlanInput,
    options?: TaskProgressOptions<{ items: SpritePromptPair[] }>,
  ) => Promise<{ items: SpritePromptPair[] }>;
  renderSprite: (
    input: SpritePromptPair & {
      name: string;
      referenceImage?: string;
      removeBackground?: boolean;
      h3Resolution?: H3SpriteResolution;
    } & SpriteMattingOptions,
    options?: TaskProgressOptions<GeneratedCharacterSprite>,
  ) => Promise<GeneratedCharacterSprite>;
  animateSprite: (
    input: CharacterSpriteAnimationInput,
    options?: TaskProgressOptions<GeneratedCharacterSprite>,
  ) => Promise<GeneratedCharacterSprite>;
  getSpriteMouthSetup: () => Promise<SpriteMouthSetup>;
  configureSpriteMouth: (input: { pythonPath?: string; device?: "auto" | "cpu" | "cuda" }) => Promise<SpriteMouthSetup>;
  importSpriteMouthModels: (input: { paths: string[] }) => Promise<SpriteMouthSetup>;
  downloadSpriteMouthModels: (options?: TaskProgressOptions<SpriteMouthSetup>) => Promise<SpriteMouthSetup>;
  installSpriteMouthRuntime: (options?: TaskProgressOptions<SpriteMouthSetup>) => Promise<SpriteMouthSetup>;
  generateSpriteMouth: (
    input: SpriteMouthInput,
    options?: TaskProgressOptions<GeneratedSpriteMouth>,
  ) => Promise<GeneratedSpriteMouth>;
  readSpriteMouth: (path: string) => Promise<GeneratedSpriteMouth>;
  saveSpriteMouths: (input: {
    name: string;
    eyesOnly?: boolean;
    items: { taskId: string; correction?: SpriteMouthCorrection; eyeFrames?: SpriteEyeFrames }[];
  }) => Promise<Character>;
  removeSpriteMouth: (input: { name: string; spritePath: string }) => Promise<Character>;
  analyzeSpriteTransitions: (
    input: { name: string },
    options?: TaskProgressOptions<SpriteTransitionAnalysis>,
  ) => Promise<SpriteTransitionAnalysis>;
  generateSpriteTransition: (
    input: SpriteTransitionInput,
    options?: TaskProgressOptions<GeneratedSpriteTransition>,
  ) => Promise<GeneratedSpriteTransition>;
  saveSpriteTransitions: (input: { name: string; items: { taskId: string }[] }) => Promise<Character>;
  importGeneratedSprites: (input: {
    name: string;
    items: { taskId: string; tagging: string; replace?: { index: number; path: string } }[];
    replace?: { index: number; path: string };
  }) => Promise<Character>;
  captureSpriteFrame: (
    input: { name: string; taskId: string; seconds: number; removeBackground?: boolean } & SpriteMattingOptions,
    options?: TaskProgressOptions<GeneratedCharacterSprite>,
  ) => Promise<GeneratedCharacterSprite>;
  removeSpriteBackground: (
    input: { name: string; taskId: string } & SpriteMattingOptions,
    options?: TaskProgressOptions<GeneratedCharacterSprite>,
  ) => Promise<GeneratedCharacterSprite>;
  delete: (name: string, id?: string) => Promise<void>;
  /** A lock only stops deleting and restoring by accident: anyone can take it off again. */
  deletionGuard: (id: string, action: "status" | "lock" | "unlock") => Promise<{ locked: boolean; ok: boolean }>;
  /** Optional bulk lookup returning IDs of currently locked characters in a single round-trip. */
  listDeletionLocks?: () => Promise<string[]>;
  /** Clears the built-in persona's text, pictures and voices; its memories stay. */
  resetSelfPersona: () => Promise<{ character: Character; filesRemain: boolean }>;
  deleteMemory: (name: string, memoryId: string, options?: { sessionId?: string }) => Promise<CharacterMemoryList>;
  deleteMemories: (
    name: string,
    memoryIds: string[],
    options?: { sessionId?: string },
  ) => Promise<CharacterMemoryBatchDeleteResult>;
  pinMemory: (input: {
    name: string;
    memoryId: string;
    pinned: boolean;
    sessionId?: string;
  }) => Promise<CharacterMemoryList>;
  awakenMemory: (input: { name: string; memoryId: string; sessionId?: string }) => Promise<CharacterMemoryList>;
  deleteSpriteVoice: (name: string, spriteIndex: number) => Promise<Character>;
  ensureBriefs: (names: string[]) => Promise<CharacterBriefBatchResult>;
  export: (name: string) => Promise<string>;
  generateBrief: (input: { name: string; setting: string }) => Promise<CharacterBriefResult>;
  generateSetting: (input: { name: string; setting: string }) => Promise<CharacterSettingResult>;
  import: (items: File[] | string[]) => Promise<ImportedCharacter[]>;
  list: () => Promise<Character[]>;
  revision: () => Promise<string>;
  getMem0Status: () => Promise<Mem0Status>;
  importMemories: (
    name: string,
    items: File[],
    options?: TaskProgressOptions<CharacterMemoryImportResult>,
  ) => Promise<CharacterMemoryImportResult>;
  listMemories: (name: string, options?: CharacterMemoryListOptions) => Promise<CharacterMemoryList>;
  exportMemories: (input: CharacterMemoryExportInput) => Promise<CharacterMemoryExportResult>;
  previewMemoryImport: (name: string, items: File[]) => Promise<CharacterMemoryImportPreview>;
  remember: (name: string, content: string, options?: CharacterMemoryRememberOptions) => Promise<CharacterMemoryList>;
  searchMemories: (input: CharacterMemorySearchInput) => Promise<CharacterMemoryList>;
  save: (character: Character, originalName?: string) => Promise<Character>;
  saveEmotionTags: (name: string, emotionTags: string) => Promise<Character>;
  saveSpriteScale: (name: string, scale: number) => Promise<Character>;
  saveSpriteGroups: (input: SaveSpriteGroupsInput) => Promise<Character>;
  autoGroupSprites: (input: {
    name: string;
    avatarType?: string;
    overwriteExisting?: boolean;
    apply?: boolean;
  }) => Promise<AutoGroupSpritesResult>;
  saveSpriteVoiceText: (name: string, spriteIndex: number, voiceText: string) => Promise<Character>;
  saveSpriteVoiceType: (name: string, spriteIndex: number, voiceType: SpriteVoiceType) => Promise<Character>;
  deleteAllSprites: (name: string) => Promise<Character>;
  deleteSprite: (name: string, spriteIndex: number) => Promise<Character>;
  translateFields: (input: {
    characterSetting: string;
    emotionTags: string;
    name: string;
  }) => Promise<CharacterTranslateResult>;
  uploadSprites: (input: { emotionTags: string; name: string; paths: string[]; group?: string }) => Promise<Character>;
  uploadSpriteVoice: (input: {
    name: string;
    spriteIndex: number;
    voicePath: string;
    voiceText: string;
    voiceType?: SpriteVoiceType;
  }) => Promise<Character>;
}
