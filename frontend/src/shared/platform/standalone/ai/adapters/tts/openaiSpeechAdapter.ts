import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import type { StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("openai-tts");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.openai.com/v1";
const DEFAULT_MODEL = SPEC?.defaultModel || "gpt-4o-mini-tts";
const DEFAULT_VOICE = "alloy";
const LLM_KEY_ALIASES = SPEC?.llmKeyAliases ?? [];

export const openaiSpeechTtsAdapter: StandaloneTtsAdapter = {
  id: "openai-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.openaiLabel");
  },
  browserCors: "supported",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.openaiDesc");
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
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.openaiApiKey");
      },
      labelKey: "api.tts.cloud.extra.apiKey",
      type: "str",
      secret: true,
      default: "",
    },
    model: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.openaiModelId");
      },
      labelKey: "api.tts.cloud.extra.model",
      type: "str",
      default: DEFAULT_MODEL,
    },
    voice: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.defaultVoice");
      },
      labelKey: "api.tts.cloud.extra.voice",
      descriptionKey: "api.tts.cloud.extra.voiceDesc",
      type: "str",
      default: DEFAULT_VOICE,
    },
    base_url: {
      label: "API Base URL",
      labelKey: "api.tts.cloud.extra.baseUrl",
      type: "str",
      default: DEFAULT_BASE_URL,
    },
    character_voices: {
      label: "Per-character Voice IDs",
      labelKey: "api.tts.cloud.extra.characterVoices",
      descriptionKey: "api.tts.cloud.extra.characterVoicesDesc",
      type: "str",
      default: "",
    },
    response_format: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.audioFormat");
      },
      labelKey: "api.tts.cloud.extra.responseFormat",
      type: "str",
      choices: ["mp3", "wav", "opus", "flac"],
      default: "mp3",
    },
  },
  async synthesize(
    input: StandaloneTtsInput,
    extra: Record<string, unknown>,
    http: StandaloneHttpClient,
  ): Promise<Blob | null> {
    const text = input.text.trim();
    if (!text) return null;

    const baseUrl = (strField(extra, "base_url", "base_api_url") || DEFAULT_BASE_URL)
      .replace(/\/+$/, "")
      .replace(/\/audio\/speech$/i, "");
    const isLoopback = (() => {
      try {
        const parsed = new URL(baseUrl);
        const host = parsed.hostname.toLowerCase();
        return (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          (host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0" || host === "::1" || host === "[::1]")
        );
      } catch {
        return false;
      }
    })();
    const apiKey = resolveCloudTtsApiKey(input, extra, LLM_KEY_ALIASES);
    if (!apiKey && !isLoopback) return null;

    const model = strField(extra, "model") || DEFAULT_MODEL;
    const voice = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");
    const responseFormat = strField(extra, "response_format") || "mp3";
    const speed =
      typeof input.speed === "number" && Number.isFinite(input.speed) ? Math.min(4, Math.max(0.25, input.speed)) : 1.0;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const resp = await http({
      url: `${baseUrl}/audio/speech`,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        input: text,
        voice,
        response_format: responseFormat,
        speed,
      }),
      timeoutMs: 45_000,
      signal: input.signal,
    });

    if (!resp.ok || resp.body.byteLength < 64) return null;

    const mime =
      resp.headers["content-type"]?.split(";")[0]?.trim() ||
      (responseFormat === "wav"
        ? "audio/wav"
        : responseFormat === "opus"
          ? "audio/ogg"
          : responseFormat === "flac"
            ? "audio/flac"
            : "audio/mpeg");
    return toSafeBlob(resp.body, mime);
  },
};
