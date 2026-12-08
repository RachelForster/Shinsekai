import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import type { StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { blobToDataUri, resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("siliconflow-tts");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.siliconflow.cn/v1";
const DEFAULT_MODEL = SPEC?.defaultModel || "FunAudioLLM/CosyVoice2-0.5B";
const DEFAULT_VOICE = "FunAudioLLM/CosyVoice2-0.5B:claire";
const LLM_KEY_ALIASES = SPEC?.llmKeyAliases ?? [];

export const siliconflowTtsAdapter: StandaloneTtsAdapter = {
  id: "siliconflow-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.siliconflowLabel");
  },
  browserCors: "supported",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.siliconflowDesc");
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
    enable_zero_shot: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.openaiZeroShot");
      },
      labelKey: "api.tts.cloud.extra.enableZeroShot",
      type: "bool",
      default: true,
    },
    response_format: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.audioFormat");
      },
      labelKey: "api.tts.cloud.extra.responseFormat",
      type: "str",
      choices: ["mp3", "wav", "opus"],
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

    const apiKey = resolveCloudTtsApiKey(input, extra, LLM_KEY_ALIASES);
    if (!apiKey) return null;

    const baseUrl = (strField(extra, "base_url", "base_api_url") || DEFAULT_BASE_URL)
      .replace(/\/+$/, "")
      .replace(/\/audio\/speech$/i, "");
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const voice = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");
    const responseFormat = strField(extra, "response_format") || "mp3";
    const speed =
      typeof input.speed === "number" && Number.isFinite(input.speed) ? Math.min(2, Math.max(0.5, input.speed)) : 1.0;
    const enableZeroShot = extra.enable_zero_shot !== false;

    const buildBody = async (withZeroShot: boolean): Promise<Record<string, unknown>> => {
      const payload: Record<string, unknown> = {
        model,
        input: text,
        voice,
        response_format: responseFormat,
        speed,
      };
      if (withZeroShot && input.referAudioBlob && input.referAudioText?.trim()) {
        const dataUri = await blobToDataUri(input.referAudioBlob);
        payload.references = [
          {
            audio: dataUri,
            text: input.referAudioText.trim(),
          },
        ];
        delete payload.voice;
      }
      return payload;
    };

    const sendRequest = async (payload: Record<string, unknown>) =>
      http({
        url: `${baseUrl}/audio/speech`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        timeoutMs: 45_000,
        signal: input.signal,
      });

    let resp = await sendRequest(await buildBody(enableZeroShot));
    if (!resp.ok && enableZeroShot && input.referAudioBlob) {
      resp = await sendRequest(await buildBody(false));
    }
    if (!resp.ok || resp.body.byteLength < 64) return null;

    const mime =
      resp.headers["content-type"]?.split(";")[0]?.trim() ||
      (responseFormat === "wav" ? "audio/wav" : responseFormat === "opus" ? "audio/ogg" : "audio/mpeg");
    return toSafeBlob(resp.body, mime);
  },
};
