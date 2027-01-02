import { getTtsProviderSpec } from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";
import type { StandaloneHttpClient } from "../../httpClient";
import type { StandaloneTtsAdapter, StandaloneTtsInput } from "../types";
import { parseCharacterVoices, readBlobBytes, strField, toSafeBlob } from "./shared";

const SPEC = getTtsProviderSpec("fish-audio-cloud");
const DEFAULT_BASE_URL = SPEC?.defaultCloudBaseUrl || "https://api.fish.audio";
const DEFAULT_MODEL = SPEC?.defaultModel || "s2-pro";

function encodeMsgpack(value: unknown, buf: number[] = []): Uint8Array {
  if (value === null || value === undefined) {
    buf.push(0xc0);
  } else if (typeof value === "boolean") {
    buf.push(value ? 0xc3 : 0xc2);
  } else if (typeof value === "number") {
    if (Number.isInteger(value) && value >= 0 && value <= 0x7f) {
      buf.push(value);
    } else if (Number.isInteger(value) && value >= -32 && value < 0) {
      buf.push(value & 0xff);
    } else if (Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
      buf.push(0xce, (value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
    } else {
      buf.push(0xcb);
      const view = new DataView(new ArrayBuffer(8));
      view.setFloat64(0, value, false);
      for (let i = 0; i < 8; i += 1) buf.push(view.getUint8(i));
    }
  } else if (typeof value === "string") {
    const encoded = new TextEncoder().encode(value);
    const len = encoded.length;
    if (len <= 31) buf.push(0xa0 | len);
    else if (len <= 0xff) buf.push(0xd9, len);
    else if (len <= 0xffff) buf.push(0xda, (len >>> 8) & 0xff, len & 0xff);
    else buf.push(0xdb, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    for (let i = 0; i < len; i += 1) buf.push(encoded[i]);
  } else if (value instanceof Uint8Array) {
    const len = value.length;
    if (len <= 0xff) buf.push(0xc4, len);
    else if (len <= 0xffff) buf.push(0xc5, (len >>> 8) & 0xff, len & 0xff);
    else buf.push(0xc6, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    for (let i = 0; i < len; i += 1) buf.push(value[i]);
  } else if (Array.isArray(value)) {
    const len = value.length;
    if (len <= 15) buf.push(0x90 | len);
    else buf.push(0xdc, (len >>> 8) & 0xff, len & 0xff);
    for (const item of value) encodeMsgpack(item, buf);
  } else if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const len = entries.length;
    if (len <= 15) buf.push(0x80 | len);
    else buf.push(0xde, (len >>> 8) & 0xff, len & 0xff);
    for (const [k, v] of entries) {
      encodeMsgpack(k, buf);
      encodeMsgpack(v, buf);
    }
  }
  return new Uint8Array(buf);
}

export const fishAudioCloudAdapter: StandaloneTtsAdapter = {
  id: "fish-audio-cloud",
  get label() {
    return translateRuntimeMessage("plat.standalone.tts.fishCloudLabel");
  },
  browserCors: "proxy-only",
  get description() {
    return translateRuntimeMessage("plat.standalone.tts.fishCloudDesc");
  },
  schema: {
    api_key: {
      label: "Fish Audio API Key",
      labelKey: "ops.api.tts.fishAudio.extra.apiKey",
      type: "str",
      secret: true,
      default: "",
    },
    model: {
      label: "Fish Audio Model",
      labelKey: "ops.api.tts.fishAudio.extra.model",
      descriptionKey: "ops.api.tts.fishAudio.extra.modelDesc",
      type: "str",
      default: DEFAULT_MODEL,
    },
    reference_id: {
      label: "Default Reference Voice ID",
      labelKey: "ops.api.tts.fishAudio.extra.referenceId",
      descriptionKey: "ops.api.tts.fishAudio.extra.referenceIdDesc",
      type: "str",
      default: "",
    },
    base_url: {
      label: "API Base URL",
      labelKey: "api.tts.cloud.extra.baseUrl",
      type: "str",
      default: DEFAULT_BASE_URL,
    },
    character_reference_ids: {
      label: "Per-character Reference IDs",
      labelKey: "ops.api.tts.fishAudio.extra.characterReferenceIds",
      descriptionKey: "ops.api.tts.fishAudio.extra.characterReferenceIdsDesc",
      type: "str",
      default: "",
    },
    latency: {
      label: "Latency Mode",
      labelKey: "ops.api.tts.fishAudio.extra.latency",
      descriptionKey: "ops.api.tts.fishAudio.extra.latencyDesc",
      type: "str",
      choices: ["normal", "balanced"],
      default: "normal",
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
      .replace(/\/v1(?:\/tts)?$/i, "");
    const model = strField(extra, "model") || DEFAULT_MODEL;
    const charMap = parseCharacterVoices(extra.character_reference_ids);
    const refId = charMap[input.characterName.trim()] || strField(extra, "reference_id", "voice", "default_voice_id");

    const payload: Record<string, unknown> = {
      text,
      format: "mp3",
      latency: strField(extra, "latency") === "balanced" ? "balanced" : "normal",
      normalize: extra.normalize !== false,
    };
    if (typeof input.speed === "number" && Number.isFinite(input.speed) && Math.abs(input.speed - 1.0) > 0.001) {
      payload.prosody = { speed: Math.min(2, Math.max(0.5, input.speed)) };
    }

    let body: string | Uint8Array;
    let contentType = "application/json";
    if (refId) {
      payload.reference_id = refId;
      body = JSON.stringify(payload);
    } else if (input.referAudioBlob) {
      const refBytes = await readBlobBytes(input.referAudioBlob);
      payload.references = [{ audio: refBytes, text: (input.referAudioText ?? "").trim() }];
      body = encodeMsgpack(payload);
      contentType = "application/msgpack";
    } else {
      body = JSON.stringify(payload);
    }

    const resp = await http({
      url: `${baseUrl}/v1/tts`,
      method: "POST",
      headers: {
        "Content-Type": contentType,
        Authorization: `Bearer ${apiKey}`,
        model,
      },
      body,
      timeoutMs: 60_000,
      signal: input.signal,
    });
    if (!resp.ok || resp.body.byteLength < 64) return null;
    const mime = resp.headers["content-type"]?.split(";")[0]?.trim() || "audio/mpeg";
    return toSafeBlob(resp.body, mime);
  },
};
