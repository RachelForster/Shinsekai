import type { ApiConfig, SystemConfig, SystemRemoteAccessConfig } from "../../config/generatedConfigTypes";
import type { Character, Mem0Status } from "./characterTypes";
import type { TaskProgressOptions, TaskSnapshot } from "./taskTypes";
import type { Background, Effect } from "./workspaceTypes";

export type { ApiConfig, SystemConfig, SystemRemoteAccessConfig };

export interface NetworkProxyDetectionResult {
  http_proxy_url: string;
  https_proxy_url: string;
  socks5_proxy_url: string;
  source: string;
}

export interface AdapterExtraFieldSchema {
  choices?: string[];
  default?: unknown;
  description?: string;
  descriptionKey?: string;
  label?: string;
  labelKey?: string;
  max?: number;
  min?: number;
  placeholder?: string;
  placeholderKey?: string;
  secret?: boolean;
  step?: number;
  type?: "bool" | "float" | "int" | "str" | string;
}

export interface AdapterOption {
  label: string;
  schema?: Record<string, AdapterExtraFieldSchema>;
  value: string;
}

export interface AdapterCatalog {
  asr: AdapterOption[];
  llm: AdapterOption[];
  t2i: AdapterOption[];
  tts: AdapterOption[];
  vision?: AdapterOption[];
}

export interface AppConfig {
  adapter_catalog?: AdapterCatalog;
  api_config: ApiConfig;
  background_list: Background[];
  characters: Character[];
  effect_list: Effect[];
  system_config: SystemConfig;
  tts_bundle_installed_paths?: Record<string, string>;
  vision_available?: boolean;
}

export interface LlmModelOption {
  id: string;
  tags: string[];
}

export interface LlmConnectionTestResult {
  message: string;
}

export interface ComfyUIConnectionTestResult {
  ok: boolean;
  code:
    | "connected"
    | "invalid_url"
    | "timeout"
    | "unreachable"
    | "auth_required"
    | "http_error"
    | "not_comfyui"
    | "tls_error";
  httpStatus?: number;
  serverVersion?: string;
}

export type TtsBundleKind = "genie" | "gptso" | "gptso50";

export interface TtsGpuInfo {
  device?: string;
  vendor?: string;
  vendor_id?: string;
  vram_gb?: number | string;
}

export interface TtsBundleRecommendation {
  gpus: TtsGpuInfo[];
  kind: TtsBundleKind;
  platform: string;
}

export interface TtsBundleDownloadResult {
  path: string;
  provider: "genie-tts" | "gpt-sovits";
}

export interface ModelAssetRef {
  assetId: string;
  /** Resolve the variant from persisted application config; mutually exclusive with variant. */
  configured?: boolean;
  variant?: string;
}

export interface ModelAssetStatus extends ModelAssetRef {
  cached: boolean;
  downloadable: boolean;
  path?: string;
  repoId?: string;
  source: "huggingface" | "local";
  title: string;
}

export interface ModelAssetDownloadResult extends ModelAssetStatus {
  downloaded: boolean;
}

export type MusicCoverSource = "youtube" | "bilibili" | "url";

export interface MusicCoverSearchResult {
  log: string;
}

export interface MusicCoverRunInput {
  pickIndex: number;
  query: string;
  skipRvc: boolean;
  source: MusicCoverSource;
}

export interface MusicCoverRunResult {
  audioPath: string;
  log: string;
}

export type MusicCoverConfigInput = Pick<
  SystemConfig,
  | "music_cover_ffmpeg_exe"
  | "music_cover_rvc_cmd_template"
  | "music_cover_rvc_device"
  | "music_cover_rvc_f0_method"
  | "music_cover_rvc_filter_radius"
  | "music_cover_rvc_index_path"
  | "music_cover_rvc_index_rate"
  | "music_cover_rvc_model_path"
  | "music_cover_rvc_model_version"
  | "music_cover_rvc_pitch"
  | "music_cover_rvc_protect"
  | "music_cover_rvc_resample_sr"
  | "music_cover_rvc_rms_mix_rate"
  | "music_cover_uvr_cmd_template"
  | "music_cover_work_dir"
  | "music_cover_yt_dlp_exe"
>;

export interface MusicCoverConfigResult {
  message: string;
  systemConfig: SystemConfig;
}

export interface ConfigPlatform {
  cancelTtsBundleDownload: (taskId: string) => Promise<TaskSnapshot<TtsBundleDownloadResult>>;
  downloadTtsBundle: (
    input: { kind: TtsBundleKind },
    options?: TaskProgressOptions<TtsBundleDownloadResult>,
  ) => Promise<TtsBundleDownloadResult>;
  fetchLlmModels: (input: { apiKey: string; baseUrl: string; provider: string }) => Promise<LlmModelOption[]>;
  testLlmConnection: (input: {
    apiKey: string;
    baseUrl: string;
    model: string;
    provider: string;
  }) => Promise<LlmConnectionTestResult>;
  testComfyuiConnection: (input: { baseUrl: string }) => Promise<ComfyUIConnectionTestResult>;
  get: () => Promise<AppConfig>;
  detectNetworkProxy: () => Promise<NetworkProxyDetectionResult>;
  getMemoryStatus: (options?: { startLoading?: boolean }) => Promise<Mem0Status>;
  getTtsBundleRecommendation: () => Promise<TtsBundleRecommendation>;
  saveApi: (config: ApiConfig) => Promise<ApiConfig>;
  saveSystem: (config: SystemConfig) => Promise<SystemConfig>;
}

export interface ModelAssetsPlatform {
  download: (
    input: ModelAssetRef,
    options?: TaskProgressOptions<ModelAssetDownloadResult>,
  ) => Promise<ModelAssetDownloadResult>;
  status: (input: ModelAssetRef) => Promise<ModelAssetStatus>;
}

export interface MusicCoverPlatform {
  run: (input: MusicCoverRunInput, options?: TaskProgressOptions<MusicCoverRunResult>) => Promise<MusicCoverRunResult>;
  saveConfig: (input: MusicCoverConfigInput) => Promise<MusicCoverConfigResult>;
  search: (input: { query: string; source: MusicCoverSource }) => Promise<MusicCoverSearchResult>;
}
