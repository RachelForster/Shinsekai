import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import { base64ToBytes, standaloneHttpJson, type StandaloneHttpClient } from "../../httpClient";
import { normalizeVoiceLanguageCode } from "../../voiceLanguage";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("qwen-tts");
const DEFAULT_ENDPOINT =
  SPEC?.defaultCloudBaseUrl || "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const DEFAULT_MODEL = SPEC?.defaultModel || "qwen3-tts-flash";
const DEFAULT_VOICE = "Cherry";
const LLM_KEY_ALIASES = SPEC?.llmKeyAliases ?? [];

const QWEN_CLOUD_LANGUAGE_TYPES: Record<string, string> = {
  zh: "Chinese",
  en: "English",
  ja: "Japanese",
  ko: "Korean",
  yue: "Cantonese",
  auto: "Auto",
};

function resolveQwenCloudLanguageType(voiceLanguage?: string): string {
  const raw = String(voiceLanguage ?? "").trim();
  const normalized = normalizeVoiceLanguageCode(raw);
  if (normalized) {
    return QWEN_CLOUD_LANGUAGE_TYPES[normalized] ?? raw;
  }
  return "Chinese";
}

function resolveDashscopeEndpoint(rawUrl: string): string {
  const clean = (rawUrl || DEFAULT_ENDPOINT).trim().replace(/\/+$/, "");
  const low = clean.toLowerCase();
  if (low.endsWith("/services/aigc/multimodal-generation/generation")) return clean;
  if (low.endsWith("/api/v1")) return `${clean}/services/aigc/multimodal-generation/generation`;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (
      (host === "dashscope.aliyuncs.com" || host.endsWith(".dashscope.aliyuncs.com")) &&
      !parsed.pathname.toLowerCase().includes("/services/")
    ) {
      return `${clean}/api/v1/services/aigc/multimodal-generation/generation`;
    }
  } catch {
    // Preserve non-URL custom values as-is.
  }
  return clean;
}

interface QwenTtsResponse {
  output?: {
    audio?: {
      url?: string;
      data?: string;
    };
  };
}

export const qwenTtsAdapter: StandaloneTtsAdapter = {
  id: "qwen-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.qwenLabel");
  },
  browserCors: "proxy-only",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.qwenDesc");
  },
  schema: {
    reuse_llm_key: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.openaiReuseKey");
      },
      labelKey: "api.tts.cloud.extra.reuseLlmKey",
      type: "bool",
      default: true,
    },
    api_key: {
      label: "DashScope API Key",
      labelKey: "api.tts.cloud.extra.apiKey",
      type: "str",
      secret: true,
      default: "",
    },
    model: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.model");
      },
      labelKey: "api.tts.cloud.extra.model",
      type: "str",
      default: DEFAULT_MODEL,
    },
    voice: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.qwenVoice");
      },
      labelKey: "api.tts.cloud.extra.voice",
      descriptionKey: "api.tts.cloud.extra.voiceDesc",
      type: "str",
      default: DEFAULT_VOICE,
    },
    base_url: {
      label: "DashScope Endpoint",
      labelKey: "api.tts.cloud.extra.baseUrl",
      type: "str",
      default: DEFAULT_ENDPOINT,
    },
    character_voices: {
      label: "Per-character Voice IDs",
      labelKey: "api.tts.cloud.extra.characterVoices",
      descriptionKey: "api.tts.cloud.extra.characterVoicesDesc",
      type: "str",
      default: "",
    },
  },
  async synthesize(
    input: StandaloneTtsInput,
    extra: Record<string, unknown>,
    http: StandaloneHttpClient,
  ): Promise<Blob | null> {
    const apiKey = resolveCloudTtsApiKey(input, extra, LLM_KEY_ALIASES);
    const text = input.text.trim();
    if (!apiKey || !text) return null;

    const endpoint = resolveDashscopeEndpoint(strField(extra, "base_url", "base_api_url"));
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const voice = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");

    const { data } = await standaloneHttpJson<QwenTtsResponse>({
      url: endpoint,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: {
          text,
          voice,
          language_type: resolveQwenCloudLanguageType(input.voiceLanguage),
        },
      }),
      timeoutMs: 45_000,
      signal: input.signal,
    });

    if (data.output?.audio?.data) {
      return toSafeBlob(base64ToBytes(data.output.audio.data), "audio/wav");
    }
    if (data.output?.audio?.url) {
      const audioResp = await http({
        url: data.output.audio.url,
        method: "GET",
        timeoutMs: 30_000,
        signal: input.signal,
      });
      if (audioResp.ok && audioResp.body.byteLength > 64) {
        const mime = audioResp.headers["content-type"]?.split(";")[0]?.trim() || "audio/wav";
        return toSafeBlob(audioResp.body, mime);
      }
    }
    return null;
  },
};
