import type { ApiConfig } from "../../entities/config/types";
import {
  LOCAL_SERVER_TTS_PROVIDERS as LOCAL_SERVER_TTS_PROVIDER_LIST,
  OPTIONAL_PATH_TTS_PROVIDERS as OPTIONAL_PATH_TTS_PROVIDER_LIST,
  REMOTE_SERVER_TTS_PROVIDERS as REMOTE_SERVER_TTS_PROVIDER_LIST,
  SERVER_CONFIG_TTS_PROVIDERS as SERVER_CONFIG_TTS_PROVIDER_LIST,
} from "../../entities/config/providerOptions";
import { LEGACY_TTS_NONE_LABEL } from "../../shared/constants";
import { translateRuntimeMessage, type TranslateFn } from "../../shared/i18n";

export const LEGACY_DEFAULT_TTS_SERVER_URL = "http://127.0.0.1:9880";
export const HTTPS_DEFAULT_TTS_SERVER_URL = "https://127.0.0.1:9880";
export const DEFAULT_TTS_SERVER_URL = LEGACY_DEFAULT_TTS_SERVER_URL;
export const QWEN3_TTS_GGUF_DEFAULT_URL = "http://127.0.0.1:9882";
export const FISH_AUDIO_GGUF_DEFAULT_URL = "http://127.0.0.1:9882";
export const FISH_AUDIO_LOCAL_DEFAULT_URL = "http://127.0.0.1:8080";

const LOCAL_SERVER_TTS_PROVIDERS = new Set<string>(LOCAL_SERVER_TTS_PROVIDER_LIST);
const REMOTE_SERVER_TTS_PROVIDERS = new Set<string>(REMOTE_SERVER_TTS_PROVIDER_LIST);
const OPTIONAL_PATH_TTS_PROVIDERS = new Set<string>(OPTIONAL_PATH_TTS_PROVIDER_LIST);
const SERVER_CONFIG_TTS_PROVIDERS = new Set<string>(SERVER_CONFIG_TTS_PROVIDER_LIST);
const TTS_PROVIDER_DEFAULT_URLS: Record<string, string> = {
  "fish-audio-gguf": FISH_AUDIO_GGUF_DEFAULT_URL,
  "fish-audio-local": FISH_AUDIO_LOCAL_DEFAULT_URL,
  "genie-tts": DEFAULT_TTS_SERVER_URL,
  "gpt-sovits": DEFAULT_TTS_SERVER_URL,
  "index-tts": LEGACY_DEFAULT_TTS_SERVER_URL,
  "qwen3-tts-gguf": QWEN3_TTS_GGUF_DEFAULT_URL,
};
const BUILTIN_TTS_SERVER_URLS = new Set([
  LEGACY_DEFAULT_TTS_SERVER_URL,
  HTTPS_DEFAULT_TTS_SERVER_URL,
  DEFAULT_TTS_SERVER_URL,
  QWEN3_TTS_GGUF_DEFAULT_URL,
  FISH_AUDIO_GGUF_DEFAULT_URL,
  FISH_AUDIO_LOCAL_DEFAULT_URL,
]);
const TTS_PROVIDER_ALIASES: Record<string, string> = {
  elevenlabs: "elevenlabs-tts",
  "elevenlabs-tts": "elevenlabs-tts",
  "fish-audio": "fish-audio-cloud",
  "fish-audio-cloud": "fish-audio-cloud",
  "fish-audio-gguf": "fish-audio-gguf",
  "fish-audio-local": "fish-audio-local",
  "fish-audio-s2-pro": "fish-audio-cloud",
  "fish-audio-s2-pro-gguf": "fish-audio-gguf",
  "fish-audio-s2-pro-local": "fish-audio-local",
  "genie tts": "genie-tts",
  "gpt sovits": "gpt-sovits",
  "gpt-sovits": "gpt-sovits",
  kaggle: "kaggle-gpt-sovits",
  "kaggle gpt sovits": "kaggle-gpt-sovits",
  "kaggle gpt-sovits": "kaggle-gpt-sovits",
  "kaggle-gpt-sovits": "kaggle-gpt-sovits",
  "llama-tts": "qwen3-tts-gguf",
  minimax: "minimax-tts",
  "minimax-tts": "minimax-tts",
  openai: "openai-tts",
  "openai-speech": "siliconflow-tts",
  "openai-tts": "openai-tts",
  qwen: "qwen-tts",
  "qwen-tts": "qwen-tts",
  "qwen3 tts": "qwen3-tts-gguf",
  "qwen3 tts gguf": "qwen3-tts-gguf",
  "qwen3-tts": "qwen3-tts-gguf",
  "qwen3-tts-gguf": "qwen3-tts-gguf",
  siliconflow: "siliconflow-tts",
  "siliconflow-tts": "siliconflow-tts",
};

const defaultTtsTranslator: TranslateFn = (key, values) => translateRuntimeMessage(key, values);

export function normalizeTtsProvider(provider: string) {
  const normalized = String(provider || "")
    .trim()
    .toLowerCase();
  if (!normalized) {
    return "gpt-sovits";
  }
  if (["none", "off", "disable", "disabled", LEGACY_TTS_NONE_LABEL].includes(normalized)) {
    return "none";
  }
  return TTS_PROVIDER_ALIASES[normalized] ?? normalized;
}

export function ttsSharedServerFieldCopy(provider: string, t: TranslateFn = defaultTtsTranslator) {
  switch (normalizeTtsProvider(provider)) {
    case "genie-tts":
      return {
        pathDescription: t("ops.api.tts.genie.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.genie.pathLabel"),
        pathPlaceholder: t("ops.api.tts.genie.pathPlaceholder"),
        urlDescription: t("ops.api.tts.genie.urlDesc"),
        urlLabel: t("ops.api.tts.genie.urlLabel"),
        urlPlaceholder: t("ops.api.tts.genie.urlPlaceholder"),
      };
    case "index-tts":
      return {
        pathDescription: t("ops.api.tts.indexTts.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.indexTts.pathLabel"),
        pathPlaceholder: t("ops.api.tts.indexTts.pathPlaceholder"),
        urlDescription: t("ops.api.tts.indexTts.urlDesc"),
        urlLabel: t("ops.api.tts.indexTts.urlLabel"),
        urlPlaceholder: t("ops.api.tts.indexTts.urlPlaceholder"),
      };
    case "kaggle-gpt-sovits":
      return {
        pathDescription: t("ops.api.tts.kaggle.pathDesc"),
        pathDisabledReason: t("ops.api.tts.kaggle.pathDisabledReason"),
        pathLabel: t("ops.api.tts.kaggle.pathLabel"),
        pathPlaceholder: t("ops.api.tts.kaggle.pathPlaceholder"),
        urlDescription: t("ops.api.tts.kaggle.urlDesc"),
        urlLabel: t("ops.api.tts.kaggle.urlLabel"),
        urlPlaceholder: t("ops.api.tts.kaggle.urlPlaceholder"),
      };
    case "gpt-sovits":
      return {
        pathDescription: t("ops.api.tts.gptSovits.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.gptSovits.pathLabel"),
        pathPlaceholder: t("ops.api.tts.gptSovits.pathPlaceholder"),
        urlDescription: t("ops.api.tts.gptSovits.urlDesc"),
        urlLabel: t("ops.api.tts.gptSovits.urlLabel"),
        urlPlaceholder: t("ops.api.tts.gptSovits.urlPlaceholder"),
      };
    case "fish-audio-gguf":
      return {
        pathDescription: t("ops.api.tts.fishAudioGguf.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.fishAudioGguf.pathLabel"),
        pathPlaceholder: t("ops.api.tts.fishAudioGguf.pathPlaceholder"),
        urlDescription: t("ops.api.tts.fishAudioGguf.urlDesc"),
        urlLabel: t("ops.api.tts.fishAudioGguf.urlLabel"),
        urlPlaceholder: t("ops.api.tts.fishAudioGguf.urlPlaceholder"),
      };
    case "fish-audio-local":
      return {
        pathDescription: t("ops.api.tts.fishAudioLocal.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.fishAudioLocal.pathLabel"),
        pathPlaceholder: t("ops.api.tts.fishAudioLocal.pathPlaceholder"),
        urlDescription: t("ops.api.tts.fishAudioLocal.urlDesc"),
        urlLabel: t("ops.api.tts.fishAudioLocal.urlLabel"),
        urlPlaceholder: t("ops.api.tts.fishAudioLocal.urlPlaceholder"),
      };
    case "qwen3-tts-gguf":
      return {
        pathDescription: t("ops.api.tts.qwen3Gguf.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.qwen3Gguf.pathLabel"),
        pathPlaceholder: t("ops.api.tts.qwen3Gguf.pathPlaceholder"),
        urlDescription: t("ops.api.tts.qwen3Gguf.urlDesc"),
        urlLabel: t("ops.api.tts.qwen3Gguf.urlLabel"),
        urlPlaceholder: t("ops.api.tts.qwen3Gguf.urlPlaceholder"),
      };
    default:
      return {
        pathDescription: t("ops.api.tts.default.pathDesc"),
        pathDisabledReason: undefined,
        pathLabel: t("ops.api.tts.default.pathLabel"),
        pathPlaceholder: t("ops.api.tts.default.pathPlaceholder"),
        urlDescription: t("ops.api.tts.default.urlDesc"),
        urlLabel: t("ops.api.tts.default.urlLabel"),
        urlPlaceholder: t("ops.api.tts.default.urlPlaceholder"),
      };
  }
}

export function defaultTtsServerUrl(provider: string) {
  return TTS_PROVIDER_DEFAULT_URLS[normalizeTtsProvider(provider)] ?? "";
}

export function ttsServerUrlOrDefault(provider: string, currentUrl: string) {
  const cleanUrl = String(currentUrl || "").trim();
  const defaultUrl = defaultTtsServerUrl(provider);
  if (defaultUrl && (!cleanUrl || BUILTIN_TTS_SERVER_URLS.has(cleanUrl))) {
    return defaultUrl;
  }
  return cleanUrl;
}

export function requiresTtsServerConfig(provider: string) {
  return SERVER_CONFIG_TTS_PROVIDERS.has(normalizeTtsProvider(provider));
}

export function requiresTtsWorkPath(provider: string) {
  return LOCAL_SERVER_TTS_PROVIDERS.has(normalizeTtsProvider(provider));
}

export function supportsTtsWorkPath(provider: string) {
  const slug = normalizeTtsProvider(provider);
  return LOCAL_SERVER_TTS_PROVIDERS.has(slug) || OPTIONAL_PATH_TTS_PROVIDERS.has(slug);
}

export function normalizeTtsServerUrlMap(raw: Record<string, string> | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(raw ?? {})) {
    const key = normalizeTtsProvider(rawKey);
    if (!key || key === "none" || !requiresTtsServerConfig(key)) {
      continue;
    }
    const cleanValue = String(rawValue || "").trim();
    if (cleanValue) {
      result[key] = cleanValue;
    }
  }
  return result;
}

export function normalizeTtsWorkPathMap(raw: Record<string, string> | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(raw ?? {})) {
    const key = normalizeTtsProvider(rawKey);
    if (!key || key === "none" || key === "kaggle-gpt-sovits" || !supportsTtsWorkPath(key)) {
      continue;
    }
    const cleanValue = String(rawValue || "").trim();
    if (cleanValue) {
      result[key] = cleanValue;
    }
  }
  return result;
}

export function updateLocalTtsUrl(config: ApiConfig, url: string, provider = config.tts_provider): ApiConfig {
  const slug = normalizeTtsProvider(provider);
  const nextUrls = normalizeTtsServerUrlMap(config.tts_server_urls);
  const nextValue = String(url ?? "");
  if (slug && slug !== "none" && requiresTtsServerConfig(slug)) {
    const trimmed = nextValue.trim();
    if (trimmed) {
      nextUrls[slug] = trimmed;
    } else {
      delete nextUrls[slug];
    }
  }
  return {
    ...config,
    gpt_sovits_url: nextValue,
    tts_server_urls: nextUrls,
  };
}

export function updateLocalTtsWorkPath(config: ApiConfig, workPath: string, provider = config.tts_provider): ApiConfig {
  const slug = normalizeTtsProvider(provider);
  const nextPaths = normalizeTtsWorkPathMap(config.tts_work_paths);
  const nextValue = String(workPath ?? "");
  if (slug && slug !== "none" && slug !== "kaggle-gpt-sovits" && supportsTtsWorkPath(slug)) {
    const trimmed = nextValue.trim();
    if (trimmed) {
      nextPaths[slug] = trimmed;
    } else {
      delete nextPaths[slug];
    }
  }
  return {
    ...config,
    gpt_sovits_api_path: slug === "kaggle-gpt-sovits" ? "" : nextValue,
    tts_work_paths: nextPaths,
  };
}

export function switchTtsProvider(config: ApiConfig, nextProviderRaw: string, installedTtsBundlePath = ""): ApiConfig {
  const prevSlug = normalizeTtsProvider(config.tts_provider);
  const nextSlug = normalizeTtsProvider(nextProviderRaw);
  const nextUrls = normalizeTtsServerUrlMap(config.tts_server_urls);
  const nextPaths = normalizeTtsWorkPathMap(config.tts_work_paths);

  // Preserve the outgoing local adapter's URL and work path so switching never loses or leaks settings.
  if (prevSlug && prevSlug !== "none" && requiresTtsServerConfig(prevSlug)) {
    const outgoingUrl = String(config.gpt_sovits_url || "").trim();
    if (outgoingUrl) {
      nextUrls[prevSlug] = outgoingUrl;
    }
    if (prevSlug !== "kaggle-gpt-sovits" && supportsTtsWorkPath(prevSlug)) {
      const outgoingPath = String(config.gpt_sovits_api_path || "").trim();
      if (outgoingPath) {
        nextPaths[prevSlug] = outgoingPath;
      } else {
        delete nextPaths[prevSlug];
      }
    }
  }

  if (!requiresTtsServerConfig(nextSlug)) {
    return {
      ...config,
      gpt_sovits_api_path: "",
      gpt_sovits_url: "",
      tts_provider: nextSlug,
      tts_server_urls: nextUrls,
      tts_work_paths: nextPaths,
    };
  }

  const targetUrl = ttsServerUrlOrDefault(nextSlug, nextUrls[nextSlug] ?? "");
  const fallbackPath = String(installedTtsBundlePath || "").trim();
  const savedPath = nextSlug === "kaggle-gpt-sovits" ? "" : (nextPaths[nextSlug] ?? "");
  const targetPath =
    nextSlug === "kaggle-gpt-sovits"
      ? ""
      : requiresTtsWorkPath(nextSlug) && !savedPath && fallbackPath
        ? fallbackPath
        : savedPath;

  if (targetUrl) {
    nextUrls[nextSlug] = targetUrl;
  }
  if (nextSlug !== "kaggle-gpt-sovits" && supportsTtsWorkPath(nextSlug) && targetPath) {
    nextPaths[nextSlug] = targetPath;
  }

  return {
    ...config,
    gpt_sovits_api_path: targetPath,
    gpt_sovits_url: targetUrl,
    tts_provider: nextSlug,
    tts_server_urls: nextUrls,
    tts_work_paths: nextPaths,
  };
}

export function applyTtsProviderDefaults(config: ApiConfig, installedTtsBundlePath = ""): ApiConfig {
  const ttsProvider = normalizeTtsProvider(config.tts_provider);
  const nextUrls = normalizeTtsServerUrlMap(config.tts_server_urls);
  const nextPaths = normalizeTtsWorkPathMap(config.tts_work_paths);
  const cleanPath =
    ttsProvider === "kaggle-gpt-sovits"
      ? ""
      : String(config.gpt_sovits_api_path || "").trim() || nextPaths[ttsProvider] || "";
  const defaultPath = String(installedTtsBundlePath || "").trim();
  const resolvedPath =
    ttsProvider === "kaggle-gpt-sovits"
      ? ""
      : requiresTtsWorkPath(ttsProvider) && !cleanPath && defaultPath
        ? defaultPath
        : cleanPath;
  const resolvedUrl = ttsServerUrlOrDefault(ttsProvider, nextUrls[ttsProvider] || config.gpt_sovits_url);
  if (requiresTtsServerConfig(ttsProvider)) {
    if (resolvedUrl) {
      nextUrls[ttsProvider] = resolvedUrl;
    }
    if (ttsProvider !== "kaggle-gpt-sovits" && supportsTtsWorkPath(ttsProvider) && resolvedPath) {
      nextPaths[ttsProvider] = resolvedPath;
    }
  }
  return {
    ...config,
    gpt_sovits_api_path: resolvedPath,
    gpt_sovits_url: resolvedUrl,
    tts_provider: ttsProvider,
    tts_server_urls: nextUrls,
    tts_work_paths: nextPaths,
  };
}

export function applyDownloadedTtsBundle(config: ApiConfig, result: { path: string; provider: string }): ApiConfig {
  const nextSlug = normalizeTtsProvider(result.provider);
  const switched = switchTtsProvider(config, nextSlug, result.path);
  return updateLocalTtsWorkPath(
    {
      ...switched,
      tts_provider: nextSlug,
    },
    result.path,
    nextSlug,
  );
}
