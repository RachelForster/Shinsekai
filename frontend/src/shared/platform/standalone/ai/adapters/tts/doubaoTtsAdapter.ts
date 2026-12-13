import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import { base64ToBytes, type StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { resolveCharacterVoice, resolveCloudTtsApiKey, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("doubao-tts");
const DEFAULT_ENDPOINT = SPEC?.defaultCloudBaseUrl || "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
const DEFAULT_MODEL = SPEC?.defaultModel || "seed-tts-2.0";
const DEFAULT_VOICE = "zh_female_vv_uranus_bigtts";
const LLM_KEY_ALIASES = SPEC?.llmKeyAliases ?? [];

function formatToMime(fmt: string): string {
  const low = fmt.trim().toLowerCase();
  if (low === "wav") return "audio/wav";
  if (low === "ogg_opus" || low === "ogg" || low === "opus") return "audio/ogg";
  return "audio/mpeg";
}

function isOpenAiCompatEndpoint(url: string): boolean {
  const low = url.trim().replace(/\/+$/, "").toLowerCase();
  return low.endsWith("/v1") || low.endsWith("/audio/speech");
}

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `doubao-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function extractVolcengineV3AudioBytes(rawBytes: Uint8Array, contentType: string): Uint8Array | null {
  const lowType = contentType.toLowerCase();
  if (lowType.startsWith("audio/") || lowType.includes("octet-stream")) {
    return rawBytes.byteLength > 0 ? rawBytes : null;
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("data:")) {
      line = line.slice(5).trim();
    }
    if (!line || line === "[DONE]") continue;
    try {
      const packet = JSON.parse(line) as { code?: number; data?: string; message?: string };
      if (typeof packet.data === "string" && packet.data.length > 0) {
        const decoded = base64ToBytes(packet.data);
        chunks.push(decoded);
        totalLen += decoded.byteLength;
      }
      if (packet.code === 20000000) {
        break;
      }
    } catch {
      // Skip non-JSON framing lines.
    }
  }

  if (totalLen === 0) return null;
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export const doubaoTtsAdapter: StandaloneTtsAdapter = {
  id: "doubao-tts",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.doubaoLabel");
  },
  browserCors: "proxy-only",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.doubaoDesc");
  },
  schema: {
    api_key: {
      label: "API Key",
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
      label: "Speaker / Voice ID",
      labelKey: "api.tts.cloud.extra.voice",
      descriptionKey: "api.tts.cloud.extra.voiceDesc",
      type: "str",
      default: DEFAULT_VOICE,
    },
    base_url: {
      label: "Doubao TTS Endpoint",
      labelKey: "api.tts.cloud.extra.baseUrl",
      type: "str",
      default: DEFAULT_ENDPOINT,
    },
    app_id: {
      label: "App ID",
      labelKey: "api.tts.cloud.extra.appId",
      type: "str",
      default: "",
    },
    access_key: {
      label: "Access Key",
      labelKey: "api.tts.cloud.extra.accessKey",
      type: "str",
      secret: true,
      default: "",
    },
    reuse_llm_key: {
      get label() {
        return translateRuntimeMessage("plat.standalone.tts.openaiReuseKey");
      },
      labelKey: "api.tts.cloud.extra.reuseLlmKey",
      type: "bool",
      default: false,
    },
    character_voices: {
      label: "Per-character Voice IDs",
      labelKey: "api.tts.cloud.extra.characterVoices",
      descriptionKey: "api.tts.cloud.extra.characterVoicesDesc",
      type: "str",
      default: "",
    },
    response_format: {
      label: "Audio Format",
      labelKey: "api.tts.cloud.extra.responseFormat",
      type: "str",
      choices: ["mp3", "wav", "ogg_opus"],
      default: "mp3",
    },
    sample_rate: {
      label: "Sample Rate",
      labelKey: "api.tts.cloud.extra.sampleRate",
      type: "str",
      choices: ["24000", "32000", "16000", "48000"],
      default: "24000",
    },
  },
  async synthesize(
    input: StandaloneTtsInput,
    extra: Record<string, unknown>,
    http: StandaloneHttpClient,
  ): Promise<Blob | null> {
    const apiKey = resolveCloudTtsApiKey(input, extra, LLM_KEY_ALIASES);
    const appId = strField(extra, "app_id");
    const accessKey = strField(extra, "access_key");
    const text = input.text.trim();
    if (!text || (!apiKey && !(appId && accessKey))) return null;

    const baseUrl = (strField(extra, "base_url", "base_api_url") || DEFAULT_ENDPOINT).replace(/\/+$/, "");
    const voice = resolveCharacterVoice(input, extra, DEFAULT_VOICE, "voice", "default_voice_id");
    let resourceId = strField(extra, "model") || DEFAULT_MODEL;
    if (voice.startsWith("S_") && resourceId.toLowerCase().startsWith("seed-tts")) {
      resourceId = "seed-icl-2.0";
    }

    const fmt = strField(extra, "response_format") || "mp3";
    const sampleRate = Number(extra.sample_rate ?? 24000) || 24000;
    const speedFactor = Math.max(0.5, Math.min(2.0, Number(input.speed ?? 1.0) || 1.0));

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Api-Resource-Id": resourceId,
      "X-Api-Request-Id": createRequestId(),
    };
    if (apiKey) {
      headers["X-Api-Key"] = apiKey;
      if (isOpenAiCompatEndpoint(baseUrl)) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
    }
    if (appId) {
      headers["X-Api-App-Id"] = appId;
    }
    if (accessKey && !apiKey) {
      headers["X-Api-Access-Key"] = accessKey;
    }

    const openAiCompat = isOpenAiCompatEndpoint(baseUrl);
    const endpoint = openAiCompat
      ? baseUrl.toLowerCase().endsWith("/audio/speech")
        ? baseUrl
        : `${baseUrl}/audio/speech`
      : baseUrl;

    const payload = openAiCompat
      ? {
          model: resourceId,
          input: text,
          voice,
          response_format: fmt === "ogg_opus" ? "opus" : fmt,
          speed: speedFactor,
        }
      : {
          user: { uid: "shinsekai" },
          req_params: {
            text,
            speaker: voice,
            audio_params: {
              format: fmt,
              sample_rate: sampleRate,
              speech_rate: Math.max(-50, Math.min(100, Math.round((speedFactor - 1.0) * 100))),
            },
            additions: JSON.stringify({ disable_markdown_filter: true }),
          },
        };

    const resp = await http({
      url: endpoint,
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 60_000,
      signal: input.signal,
    });
    if (!resp.ok || resp.body.byteLength === 0) return null;

    const contentType = resp.headers["content-type"] ?? resp.headers["Content-Type"] ?? "";
    const bytes = extractVolcengineV3AudioBytes(new Uint8Array(resp.body), contentType);
    if (!bytes || bytes.byteLength < 64) return null;
    return toSafeBlob(bytes, formatToMime(fmt));
  },
};
