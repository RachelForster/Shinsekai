import type { ApiConfig } from "../../entities/config/types";
import {
  BUILTIN_TTS_SERVER_URLS,
  TTS_PROVIDER_SPECS,
  getTtsProviderSpec,
  isServerConfigTtsSlug,
  normalizeTtsProviderSlug,
  requiresTtsWorkPathSlug,
  supportsTtsWorkPathSlug,
  type TtsServerCopyPrefix,
} from "../../shared/config/providerSpecs";
import { translateRuntimeMessage, type TranslateFn } from "../../shared/i18n";

function serverUrlOrFallback(id: string, fallback: string): string {
  return getTtsProviderSpec(id)?.defaultServerUrl || fallback;
}

export const LEGACY_DEFAULT_TTS_SERVER_URL = serverUrlOrFallback("gpt-sovits", "http://127.0.0.1:9880");
export const HTTPS_DEFAULT_TTS_SERVER_URL = "https://127.0.0.1:9880";
export const DEFAULT_TTS_SERVER_URL = LEGACY_DEFAULT_TTS_SERVER_URL;
export const QWEN3_TTS_GGUF_DEFAULT_URL = serverUrlOrFallback("qwen3-tts-gguf", "http://127.0.0.1:9882");
export const FISH_AUDIO_GGUF_DEFAULT_URL = serverUrlOrFallback("fish-audio-gguf", "http://127.0.0.1:9882");
export const FISH_AUDIO_LOCAL_DEFAULT_URL = serverUrlOrFallback("fish-audio-local", "http://127.0.0.1:8080");

const TTS_PROVIDER_DEFAULT_URLS: Record<string, string> = Object.fromEntries(
  TTS_PROVIDER_SPECS.filter((spec) => spec.defaultServerUrl).map((spec) => [spec.id, spec.defaultServerUrl]),
);

const defaultTtsTranslator: TranslateFn = (key, values) => translateRuntimeMessage(key, values);

export function normalizeTtsProvider(provider: string) {
  return normalizeTtsProviderSlug(provider, "gpt-sovits");
}

export function ttsSharedServerFieldCopy(provider: string, t: TranslateFn = defaultTtsTranslator) {
  const spec = getTtsProviderSpec(normalizeTtsProvider(provider));
  const prefix: TtsServerCopyPrefix = spec?.serverCopyPrefix ?? "default";
  return {
    pathDescription: t(`ops.api.tts.${prefix}.pathDesc`),
    pathDisabledReason: spec?.pathDisabledReasonKey ? t(spec.pathDisabledReasonKey) : undefined,
    pathLabel: t(`ops.api.tts.${prefix}.pathLabel`),
    pathPlaceholder: t(`ops.api.tts.${prefix}.pathPlaceholder`),
    urlDescription: t(`ops.api.tts.${prefix}.urlDesc`),
    urlLabel: t(`ops.api.tts.${prefix}.urlLabel`),
    urlPlaceholder: t(`ops.api.tts.${prefix}.urlPlaceholder`),
  };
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
  return isServerConfigTtsSlug(normalizeTtsProvider(provider));
}

export function requiresTtsWorkPath(provider: string) {
  return requiresTtsWorkPathSlug(normalizeTtsProvider(provider));
}

export function supportsTtsWorkPath(provider: string) {
  return supportsTtsWorkPathSlug(normalizeTtsProvider(provider));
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
    if (!key || key === "none" || !supportsTtsWorkPath(key)) {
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
  const workPathSupported = supportsTtsWorkPath(slug);
  if (slug && slug !== "none" && workPathSupported) {
    const trimmed = nextValue.trim();
    if (trimmed) {
      nextPaths[slug] = trimmed;
    } else {
      delete nextPaths[slug];
    }
  }
  return {
    ...config,
    gpt_sovits_api_path: workPathSupported ? nextValue : "",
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
    if (supportsTtsWorkPath(prevSlug)) {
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
  const nextSupportsPath = supportsTtsWorkPath(nextSlug);
  const savedPath = nextSupportsPath ? (nextPaths[nextSlug] ?? "") : "";
  const targetPath = !nextSupportsPath
    ? ""
    : requiresTtsWorkPath(nextSlug) && !savedPath && fallbackPath
      ? fallbackPath
      : savedPath;

  if (targetUrl) {
    nextUrls[nextSlug] = targetUrl;
  }
  if (nextSupportsPath && targetPath) {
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
  const workPathSupported = supportsTtsWorkPath(ttsProvider);
  const cleanPath = workPathSupported
    ? String(config.gpt_sovits_api_path || "").trim() || nextPaths[ttsProvider] || ""
    : "";
  const defaultPath = String(installedTtsBundlePath || "").trim();
  const resolvedPath = !workPathSupported
    ? ""
    : requiresTtsWorkPath(ttsProvider) && !cleanPath && defaultPath
      ? defaultPath
      : cleanPath;
  const resolvedUrl = ttsServerUrlOrDefault(ttsProvider, nextUrls[ttsProvider] || config.gpt_sovits_url);
  if (requiresTtsServerConfig(ttsProvider)) {
    if (resolvedUrl) {
      nextUrls[ttsProvider] = resolvedUrl;
    }
    if (workPathSupported && resolvedPath) {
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
