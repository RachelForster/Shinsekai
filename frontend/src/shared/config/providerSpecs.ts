import { isMessageKey, type MessageKey } from "../i18n/messages";
import rawProviderSpecs from "./generatedProviderSpecs.json";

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
  requiresApiKey: boolean;
  label?: string;
  labelKey?: MessageKey;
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
  catalogLabel: string;
  label?: string;
  labelKey?: MessageKey;
  defaultBaseUrl: string;
  defaultModel: string;
  llmProvider: string;
  llmKeyAliases: readonly string[];
  inheritsLlmBaseUrl: boolean;
}

export interface TtsProviderSpec {
  id: string;
  transportKind: TtsTransportKind;
  workPathMode: TtsWorkPathMode;
  labelKey: MessageKey;
  inSelectOptions: boolean;
  aliases: readonly string[];
  defaultServerUrl: string;
  defaultCloudBaseUrl: string;
  defaultModel: string;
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
  defaultBaseUrl: item.defaultBaseUrl,
  defaultModels: item.defaultModels,
  id: item.id,
  label: item.label ?? undefined,
  labelKey: toOptionalMessageKey(item.labelKey),
  requiresApiKey: item.requiresApiKey,
}));

export const VISION_PROVIDER_SPECS: readonly VisionProviderSpec[] = rawProviderSpecs.vision.map((item) => ({
  defaultModel: item.defaultModel,
  id: item.id,
  llmProvider: item.llmProvider,
  requiresApiKey: item.requiresApiKey,
}));

export const T2I_PROVIDER_SPECS: readonly T2iProviderSpec[] = rawProviderSpecs.t2i.map((item) => ({
  catalogLabel: item.catalogLabel,
  defaultBaseUrl: item.defaultBaseUrl,
  defaultModel: item.defaultModel,
  id: item.id,
  inheritsLlmBaseUrl: item.inheritsLlmBaseUrl,
  kind: item.kind as T2iProviderKind,
  label: item.label ?? undefined,
  labelKey: toOptionalMessageKey(item.labelKey),
  llmKeyAliases: item.llmKeyAliases,
  llmProvider: item.llmProvider,
}));

export const TTS_PROVIDER_SPECS: readonly TtsProviderSpec[] = rawProviderSpecs.tts.map((item) => ({
  aliases: item.aliases,
  allowLoopbackWithoutApiKey: item.allowLoopbackWithoutApiKey,
  defaultCloudBaseUrl: item.defaultCloudBaseUrl,
  defaultModel: item.defaultModel,
  defaultServerUrl: item.defaultServerUrl,
  id: item.id,
  inSelectOptions: item.inSelectOptions,
  inheritsLlmBaseUrl: item.inheritsLlmBaseUrl,
  labelKey: toRequiredMessageKey(item.labelKey),
  llmKeyAliases: item.llmKeyAliases,
  llmProvider: item.llmProvider,
  pathDisabledReasonKey: toOptionalMessageKey(item.pathDisabledReasonKey),
  serverCopyPrefix: toTtsServerCopyPrefix(item.serverCopyPrefix),
  transportKind: item.transportKind as TtsTransportKind,
  workPathMode: item.workPathMode as TtsWorkPathMode,
}));

export const TTS_NONE_ALIASES: readonly string[] = rawProviderSpecs.ttsNoneAliases;
export const TTS_PROVIDER_ALIASES: Readonly<Record<string, string>> = rawProviderSpecs.ttsAliases;
export const BUILTIN_TTS_SERVER_URLS: ReadonlySet<string> = new Set(rawProviderSpecs.ttsBuiltinServerUrls);

const TTS_NONE_ALIAS_SET = new Set(TTS_NONE_ALIASES);
const LLM_BY_ID = new Map(LLM_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const LLM_BY_LOWER = new Map(LLM_PROVIDER_SPECS.map((spec) => [spec.id.toLowerCase(), spec]));
const VISION_BY_ID = new Map(VISION_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const T2I_BY_ID = new Map(T2I_PROVIDER_SPECS.map((spec) => [spec.id, spec]));
const TTS_BY_ID = new Map(TTS_PROVIDER_SPECS.map((spec) => [spec.id, spec]));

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

export function getVisionProviderSpec(provider: string | undefined | null): VisionProviderSpec | undefined {
  const clean = String(provider ?? "")
    .trim()
    .toLowerCase();
  return clean ? VISION_BY_ID.get(clean) : undefined;
}

export function visionProviderRequiresApiKeyFromSpec(provider: string | undefined | null): boolean {
  return getVisionProviderSpec(provider)?.requiresApiKey ?? true;
}

export function getT2iProviderSpec(provider: string | undefined | null): T2iProviderSpec | undefined {
  const clean = String(provider ?? "")
    .trim()
    .toLowerCase();
  return clean ? T2I_BY_ID.get(clean) : undefined;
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
  const kind = TTS_BY_ID.get(slug)?.transportKind;
  return kind === "managed_cloud" || kind === "legacy_cloud" || kind === "browser_cloud";
}

export function isManagedCloudTtsSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.transportKind === "managed_cloud";
}

export function isMobileAllowedTtsSlug(provider: string | undefined | null): boolean {
  const slug = normalizeTtsProviderSlug(provider, "none");
  return slug === "none" || isManagedCloudTtsSlug(slug);
}

export function isServerConfigTtsSlug(slug: string): boolean {
  const kind = TTS_BY_ID.get(slug)?.transportKind;
  return kind === "local_server" || kind === "optional_path_server" || kind === "remote_server";
}

export function requiresTtsWorkPathSlug(slug: string): boolean {
  return TTS_BY_ID.get(slug)?.workPathMode === "required";
}

export function supportsTtsWorkPathSlug(slug: string): boolean {
  const mode = TTS_BY_ID.get(slug)?.workPathMode;
  return mode === "required" || mode === "optional";
}
