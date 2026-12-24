import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import { standaloneHttpJson, type StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("minimax-tts");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.minimaxi.com/v1";
const DEFAULT_MODEL = SPEC?.defaultModel || "speech-02-hd";
const DEFAULT_VOICE = "female-shaonv";
const LLM_KEY_ALIASES = SPEC?.llmKeyAliases ?? [];

interface MinimaxTtsResponse {
  data?: {
    audio?: string;
    status?: number;
  };
  base_resp?: {
    status_code?: number;
    status_msg?: string;
  };
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export const minimaxTtsAdapter: StandaloneTtsAdapter = {
  id: "minimax-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.minimaxLabel");
  },
  browserCors: "supported",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.minimaxDesc");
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
      label: "MiniMax API Key",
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
        return translateRuntimeMessage("plat.standalone.tts.defaultVoice");
      },
      labelKey: "api.tts.cloud.extra.voice",
      descriptionKey: "api.tts.cloud.extra.voiceDesc",
      type: "str",
      default: DEFAULT_VOICE,
    },
    group_id: {
      label: "Group ID (optional)",
      labelKey: "api.tts.cloud.extra.groupId",
      descriptionKey: "api.tts.cloud.extra.groupIdDesc",
      type: "str",
      default: "",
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
    _http: StandaloneHttpClient,
  ): Promise<Blob | null> {
    const apiKey = resolveCloudTtsApiKey(input, extra, LLM_KEY_ALIASES);
    const text = input.text.trim();
    if (!apiKey || !text) return null;

    const groupId = strField(extra, "group_id");
    const baseUrl = (strField(extra, "base_url", "base_api_url") || DEFAULT_BASE_URL)
      .replace(/\/+$/, "")
      .replace(/\/t2a_v2$/i, "");
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const voiceId = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");
    const format = strField(extra, "response_format") || "mp3";

    const query = groupId ? `?GroupId=${encodeURIComponent(groupId)}` : "";
    const { data } = await standaloneHttpJson<MinimaxTtsResponse>({
      url: `${baseUrl}/t2a_v2${query}`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        text,
        stream: false,
        voice_setting: {
          voice_id: voiceId,
          speed: input.speed ?? 1.0,
          vol: input.volume ?? 1.0,
          pitch: 0,
        },
        audio_setting: {
          sample_rate: 32000,
          bitrate: 128000,
          format,
          channel: 1,
        },
      }),
      timeoutMs: 45_000,
      signal: input.signal,
    });

    if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
      return null;
    }
    const hex = data.data?.audio;
    if (!hex) return null;
    const bytes = hexToBytes(hex);
    if (bytes.byteLength < 64) return null;
    const mime = format === "wav" ? "audio/wav" : format === "flac" ? "audio/flac" : "audio/mpeg";
    return toSafeBlob(bytes, mime);
  },
};
