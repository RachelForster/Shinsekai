import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import type { StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("elevenlabs-tts");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.elevenlabs.io/v1";
const DEFAULT_MODEL = SPEC?.defaultModel || "eleven_multilingual_v2";
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";

export const elevenlabsTtsAdapter: StandaloneTtsAdapter = {
  id: "elevenlabs-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.elevenlabsLabel");
  },
  browserCors: "supported",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.elevenlabsDesc");
  },
  schema: {
    api_key: {
      label: "ElevenLabs API Key",
      labelKey: "api.tts.cloud.extra.apiKey",
      type: "str",
      secret: true,
      default: "",
    },
    model: {
      label: "Model ID",
      labelKey: "api.tts.cloud.extra.model",
      type: "str",
      default: DEFAULT_MODEL,
    },
    voice: {
      label: "Default Voice ID",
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
    stability: {
      label: "Stability",
      labelKey: "api.tts.cloud.extra.stability",
      descriptionKey: "api.tts.cloud.extra.stabilityDesc",
      type: "float",
      min: 0,
      max: 1,
      step: 0.05,
      default: 0.5,
    },
    similarity_boost: {
      label: "Similarity Boost",
      labelKey: "api.tts.cloud.extra.similarityBoost",
      descriptionKey: "api.tts.cloud.extra.similarityBoostDesc",
      type: "float",
      min: 0,
      max: 1,
      step: 0.05,
      default: 0.75,
    },
  },
  async synthesize(
    input: StandaloneTtsInput,
    extra: Record<string, unknown>,
    http: StandaloneHttpClient,
  ): Promise<Blob | null> {
    const apiKey = strField(extra, "api_key");
    const text = input.text.trim();
    if (!apiKey || !text) return null;

    const baseUrl = (strField(extra, "base_url", "base_api_url") || DEFAULT_BASE_URL)
      .replace(/\/+$/, "")
      .replace(/\/text-to-speech$/i, "");
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const voice = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");
    const stability = typeof extra.stability === "number" ? Math.min(1, Math.max(0, extra.stability)) : 0.5;
    const similarityBoost =
      typeof extra.similarity_boost === "number" ? Math.min(1, Math.max(0, extra.similarity_boost)) : 0.75;

    const resp = await http({
      url: `${baseUrl}/text-to-speech/${encodeURIComponent(voice)}`,
      method: "POST",
      headers: {
        Accept: "audio/mpeg",
        "Content-Type": "application/json",
        "xi-api-key": apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: model,
        output_format: "mp3_44100_128",
        voice_settings: {
          stability,
          similarity_boost: similarityBoost,
        },
      }),
      timeoutMs: 45_000,
      signal: input.signal,
    });
    if (!resp.ok || resp.body.byteLength < 64) return null;
    const mime = resp.headers["content-type"]?.split(";")[0]?.trim() || "audio/mpeg";
    return toSafeBlob(resp.body, mime);
  },
};
