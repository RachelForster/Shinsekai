import { isMessageKey, type MessageKey } from "../i18n/messages";
import rawProviderSpecs from "./generatedProviderSpecs.json";

export type LlmBrowserCors = "supported" | "proxy-only";
export type T2iProviderKind = "local" | "cloud";

export type TtsTransportKind =
  | "managed_cloud"
  | "legacy_cloud"
  | "browser_cloud"
  | "local_server"
  | "optional_path_server"
  | "remote_server"
  | "local_legacy";

export type TtsWorkPathMode = "required" | "optional" | "unsupported";

export type TtsServerCopyPrefix =
  | "default"
  | "fishAudioGguf"
  | "fishAudioLocal"
  | "genie"
  | "gptSovits"
  | "indexTts"
  | "kaggle"
  | "qwen3Gguf";

export interface LlmProviderSpec {
  id: string;
  defaultBaseUrl: string;
  defaultModels: readonly string[];
  placeholderModel: string;
  requiresApiKey: boolean;
  browserCors: LlmBrowserCors;
  dropRepetitionPenalty: boolean;
  dropFrequencyPresenceOnReasoning: boolean;
  label?: string;
  labelKey?: MessageKey;
  standaloneLabelKey?: MessageKey;
  supportsFlexServiceTier: boolean;
}

export interface VisionProviderSpec {
  id: string;
  llmProvider: string;
  defaultModel: string;
  requiresApiKey: boolean;
}

export interface T2iProviderSpec {
  id: string;
  kind: T2iProviderKind;
  isCloud: boolean;
  catalogLabel: string;
  label?: string;
  labelKey?: MessageKey;
  defaultBaseUrl: string;
  defaultModel: string;
  llmProvider: string;
  llmKeyAliases: readonly string[];
  inheritsLlmBaseUrl: boolean;
}

export interface T2iDefaultsSpec {
  defaultProvider: string;
  defaultCloudProvider: string;
  defaultApiUrl: string;
  defaultPromptNodeId: string;
  defaultOutputNodeId: string;
}

export interface AsrProviderSpec {
  id: string;
  label: string;
  aliases: readonly string[];
  supportsWhisperModel: boolean;
  defaultModelPath: string;
}

export interface TtsProviderSpec {
  id: string;
  transportKind: TtsTransportKind;
  workPathMode: TtsWorkPathMode;
  isCloud: boolean;
  isBackendCloud: boolean;
  isManagedCloud: boolean;
  usesSharedServer: boolean;
  requiresWorkPath: boolean;
  supportsWorkPath: boolean;
  labelKey: MessageKey;
  inSelectOptions: boolean;
  aliases: readonly string[];
  defaultServerUrl: string;
  defaultCloudBaseUrl: string;
  defaultModel: string;
  /** Model IDs offered in the model field; any other can still be typed. */
  knownModels: readonly string[];
  /** Whether the bridge can check which `knownModels` an API key and voice can use. */
  modelProbe: boolean;
  cloudNoticeKey?: MessageKey;
  voiceIds?: readonly string[];
  llmProvider: string;
  llmKeyAliases: readonly string[];
  inheritsLlmBaseUrl: boolean;
  allowLoopbackWithoutApiKey: boolean;
  serverCopyPrefix: TtsServerCopyPrefix;
  pathDisabledReasonKey?: MessageKey;
}

const VALID_SERVER_COPY_PREFIXES = new Set<TtsServerCopyPrefix>([
  "default",
  "fishAudioGguf",
  "fishAudioLocal",
  "genie",
  "gptSovits",
  "indexTts",
  "kaggle",
  "qwen3Gguf",
]);

function toOptionalMessageKey(raw: string | null | undefined): MessageKey | undefined {
  if (!raw) {
    return undefined;
  }
  if (!isMessageKey(raw)) {
    throw new Error(`Invalid i18n message key in generatedProviderSpecs.json: ${raw}`);
  }
  return raw;
}

function toRequiredMessageKey(raw: string): MessageKey {
  if (!isMessageKey(raw)) {
    throw new Error(`Invalid i18n message key in generatedProviderSpecs.json: ${raw}`);
  }
  return raw;
}

function toTtsServerCopyPrefix(raw: string): TtsServerCopyPrefix {
  if (!raw) {
    return "default";
  }
  if (!VALID_SERVER_COPY_PREFIXES.has(raw as TtsServerCopyPrefix)) {
    throw new Error(`Invalid TTS server copy prefix in generatedProviderSpecs.json: ${raw}`);
  }
  return raw as TtsServerCopyPrefix;
}

export const LLM_PROVIDER_SPECS: readonly LlmProviderSpec[] = rawProviderSpecs.llm.map((item) => ({
  browserCors: item.browserCors as LlmBrowserCors,
  defaultBaseUrl: item.defaultBaseUrl,
  defaultModels: item.defaultModels,
  dropFrequencyPresenceOnReasoning: item.dropFrequencyPresenceOnReasoning,
  dropRepetitionPenalty: item.dropRepetitionPenalty,
  id: item.id,
  label: item.label ?? undefined,
  labelKey: toOptionalMessageKey(item.labelKey),
  placeholderModel: item.placeholderModel,
  requiresApiKey: item.requiresApiKey,
  standaloneLabelKey: toOptionalMessageKey(item.standaloneLabelKey),
  supportsFlexServiceTier: item.supportsFlexServiceTier,
}));

export const VISION_PROVIDER_SPECS: readonly VisionProviderSpec[] = rawProviderSpecs.vision.map((item) => ({
  defaultModel: item.defaultModel,
  id: item.id,
  llmProvider: item.llmProvider,
  requiresApiKey: item.requiresApiKey,
}));

export const VISION_NON_REMOTE_PROVIDERS: readonly string[] = rawProviderSpecs.visionNonRemoteProviders;

export const T2I_PROVIDER_SPECS: readonly T2iProviderSpec[] = rawProviderSpecs.t2i.map((item) => ({
  catalogLabel: item.catalogLabel,
  defaultBaseUrl: item.defaultBaseUrl,
  defaultModel: item.defaultModel,
  id: item.id,
  inheritsLlmBaseUrl: item.inheritsLlmBaseUrl,
  isCloud: item.isCloud,
  kind: item.kind as T2iProviderKind,
  label: item.label ?? undefined,
  labelKey: toOptionalMessageKey(item.labelKey),
  llmKeyAliases: item.llmKeyAliases,
  llmProvider: item.llmProvider,
}));

export const T2I_DEFAULTS: T2iDefaultsSpec = rawProviderSpecs.t2iDefaults;

export const TTS_PROVIDER_SPECS: readonly TtsProviderSpec[] = rawProviderSpecs.tts.map((item) => ({
  aliases: item.aliases,
  allowLoopbackWithoutApiKey: item.allowLoopbackWithoutApiKey,
  defaultCloudBaseUrl: item.defaultCloudBaseUrl,
  defaultModel: item.defaultModel,
  defaultServerUrl: item.defaultServerUrl,
  id: item.id,
  inSelectOptions: item.inSelectOptions,
  inheritsLlmBaseUrl: item.inheritsLlmBaseUrl,
  isBackendCloud: item.isBackendCloud,
  isCloud: item.isCloud,
  isManagedCloud: item.isManagedCloud,
  knownModels: item.knownModels,
  labelKey: toRequiredMessageKey(item.labelKey),
  llmKeyAliases: item.llmKeyAliases,
  llmProvider: item.llmProvider,
  modelProbe: item.modelProbe,
  cloudNoticeKey: toOptionalMessageKey(item.cloudNoticeKey),
  voiceIds: item.voiceIds,
  pathDisabledReasonKey: toOptionalMessageKey(item.pathDisabledReasonKey),
  requiresWorkPath: item.requiresWorkPath,
  serverCopyPrefix: toTtsServerCopyPrefix(item.serverCopyPrefix),
  supportsWorkPath: item.supportsWorkPath,
  transportKind: item.transportKind as TtsTransportKind,
  usesSharedServer: item.usesSharedServer,
  workPathMode: item.workPathMode as TtsWorkPathMode,
}));

export const ASR_PROVIDER_SPECS: readonly AsrProviderSpec[] = rawProviderSpecs.asr.map((item) => ({
  aliases: item.aliases,
  defaultModelPath: item.defaultModelPath,
  id: item.id,
  label: item.label,
  supportsWhisperModel: item.supportsWhisperModel,
}));

export const DEFAULT_ASR_PROVIDER: string = rawProviderSpecs.asrDefaultProvider;
export const ASR_PROVIDER_ALIASES: Readonly<Record<string, string>> = rawProviderSpecs.asrAliases;
export const ASR_WHISPER_MODEL_PRESETS: readonly string[] = rawProviderSpecs.asrWhisperModelPresets;
export const ASR_COMPUTE_TYPES: readonly string[] = rawProviderSpecs.asrComputeTypes;
export const VOSK_DEFAULT_MODEL_PATH: string =
  ASR_PROVIDER_SPECS.find((spec) => spec.id === "vosk")?.defaultModelPath ?? "";

export const TTS_NONE_ALIASES: readonly string[] = rawProviderSpecs.ttsNoneAliases;
export const TTS_PROVIDER_ALIASES: Readonly<Record<string, string>> = rawProviderSpecs.ttsAliases;
export const BUILTIN_TTS_SERVER_URLS: ReadonlySet<string> = new Set(rawProviderSpecs.ttsBuiltinServerUrls);

const VISION_NON_REMOTE_SET = new Set(VISION_NON_REMOTE_PROVIDERS);
const TTS_NONE_ALIAS_SET = new Set(TTS_NONE_ALIASES);
const LLM_BY_ID = new Map(LLM_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const LLM_BY_LOWER = new Map(LLM_PROVIDER_SPECS.map((spec) => [spec.id.toLowerCase(), spec]));
const VISION_BY_ID = new Map(VISION_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const T2I_BY_ID = new Map(T2I_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const TTS_BY_ID = new Map(TTS_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const ASR_BY_ID = new Map(ASR_PROVIDER_SPECS.map((spec) => [spec.id, spec]));

export function getLlmProviderSpec(provider: string | undefined | null): LlmProviderSpec | undefined {
  const clean = String(provider ?? "").trim();
  if (!clean) {
    return undefined;
  }
  return LLM_BY_ID.get(clean) ?? LLM_BY_LOWER.get(clean.toLowerCase());
}

export function llmProviderRequiresApiKeyFromSpec(provider: string | undefined | null): boolean {
  return getLlmProviderSpec(provider)?.requiresApiKey ?? true;
}

/** True when the provider accepts `service_tier: "flex"` (see `config/specs/llm.py`). Unknown/plugin LLMs: false. */
export function llmProviderSupportsFlexFromSpec(provider: string | undefined | null): boolean {
  return getLlmProviderSpec(provider)?.supportsFlexServiceTier ?? false;
}

export function getVisionProviderSpec(provider: string | undefined | null): VisionProviderSpec | undefined {
  const clean = String(provider ?? "")
    .trim()
    .toLowerCase();
  return clean ? VISION_BY_ID.get(clean) : undefined;
}

export function visionProviderRequiresApiKeyFromSpec(provider: string | undefined | null): boolean {
  return getVisionProviderSpec(provider)?.requiresApiKey ?? true;
}

export function isRemoteVisionProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider ?? "")
    .trim()
    .toLowerCase();
  return Boolean(clean) && !VISION_NON_REMOTE_SET.has(clean);
}

export function getT2iProviderSpec(provider: string | undefined | null): T2iProviderSpec | undefined {
  const clean = String(provider ?? "")
    .trim()
    .toLowerCase();
  return clean ? T2I_BY_ID.get(clean) : undefined;
}

export function isCloudT2iSlug(provider: string | undefined | null): boolean {
  return getT2iProviderSpec(provider)?.isCloud ?? false;
}

export function normalizeAsrProviderSlug(
  provider: string | undefined | null,
  defaultIfEmpty = DEFAULT_ASR_PROVIDER,
): string {
  const normalized = String(provider ?? "")
    .trim()
    .toLowerCase()
    .replace(/-/g, "_");
  if (!normalized) {
    return defaultIfEmpty;
  }
  return ASR_PROVIDER_ALIASES[normalized] ?? normalized;
}

export function getAsrProviderSpec(provider: string | undefined | null): AsrProviderSpec | undefined {
  const slug = normalizeAsrProviderSlug(provider, "");
  return slug ? ASR_BY_ID.get(slug) : undefined;
}

export function asrProviderSupportsWhisperModel(provider: string | undefined | null): boolean {
  return getAsrProviderSpec(provider)?.supportsWhisperModel ?? false;
}

export function normalizeTtsProviderSlug(provider: string | undefined | null, defaultIfEmpty = "none"): string {
  const low = String(provider ?? "")
    .trim()
    .toLowerCase();
  if (!low) {
    return defaultIfEmpty;
  }
  if (TTS_NONE_ALIAS_SET.has(low)) {
    return "none";
  }
  return TTS_PROVIDER_ALIASES[low] ?? low;
}

export function getTtsProviderSpec(provider: string | undefined | null): TtsProviderSpec | undefined {
  const slug = normalizeTtsProviderSlug(provider, "");
  if (!slug || slug === "none") {
    return undefined;
  }
  return TTS_BY_ID.get(slug);
}

export function isCloudTtsSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.isCloud ?? false;
}

export function isManagedCloudTtsSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.isManagedCloud ?? false;
}

export function isServerConfigTtsSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.usesSharedServer ?? false;
}

export function requiresTtsWorkPathSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.requiresWorkPath ?? false;
}

export function supportsTtsWorkPathSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.supportsWorkPath ?? false;
}
