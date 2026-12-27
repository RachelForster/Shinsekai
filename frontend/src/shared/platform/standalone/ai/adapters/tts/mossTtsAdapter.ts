import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import type { StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("moss-tts");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.moss.cn/v1";
const DEFAULT_MODEL = SPEC?.defaultModel || "moss-tts-2.0-pro-preview";
/** "暖暖", the public voice the MOSS documentation introduces; a request without a voice is refused. */
const DEFAULT_VOICE = "6c3152b1-1d4f-4e49-ade3-09f447712fec";
const MIME_BY_FORMAT: Record<string, string> = { flac: "audio/flac", mp3: "audio/mpeg", wav: "audio/wav" };
/** MOSS takes the English name of a language, never its code. */
const LANGUAGE_NAMES: Record<string, string> = { en: "English", ja: "Japanese", ko: "Korean", zh: "Chinese" };

/** The language for this model, or an empty string: 1.0 refuses the field, and only 1.5 knows Cantonese. */
function mossLanguage(model: string, language: string | undefined): string {
  const cleanModel = model.toLowerCase();
  if (cleanModel.startsWith("moss-tts-1.0")) return "";
  const code = (language ?? "").trim().toLowerCase().split(/[-_]/)[0];
  if (code === "yue") return cleanModel.startsWith("moss-tts-1.5") ? "Cantonese" : "";
  return LANGUAGE_NAMES[code] ?? "";
}

export const mossTtsAdapter: StandaloneTtsAdapter = {
  id: "moss-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.mossLabel");
  },
  // The service refuses the browser's CORS preflight; the phone app calls it natively.
  browserCors: "proxy-only",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.mossDesc");
  },
  schema: {
    api_key: {
      label: "MOSS API Key",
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
      descriptionKey: "api.tts.cloud.extra.mossModelDesc",
      type: "str",
      default: DEFAULT_MODEL,
    },
    voice: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.defaultVoice");
      },
      labelKey: "api.tts.cloud.extra.voice",
      descriptionKey: "api.tts.cloud.extra.mossVoiceDesc",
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
      choices: ["mp3", "wav", "flac"],
      default: "mp3",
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
      .replace(/\/audio\/speech$/i, "");
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const format = strField(extra, "response_format") || "mp3";
    const language = mossLanguage(model, input.voiceLanguage);

    const resp = await http({
      url: `${baseUrl}/audio/speech`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: text,
        voice_id: resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id"),
        response_format: format,
        ...(language ? { language } : {}),
      }),
      timeoutMs: 45_000,
      signal: input.signal,
    });
    if (!resp.ok || resp.body.byteLength < 64) return null;
    return toSafeBlob(resp.body, MIME_BY_FORMAT[format] ?? "audio/mpeg");
  },
};
