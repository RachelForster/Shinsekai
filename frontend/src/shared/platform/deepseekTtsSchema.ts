import { getTtsProviderSpec } from "../config/providerSpecs";
import type { AdapterExtraFieldSchema } from "./slices/configTypes";

const spec = getTtsProviderSpec("deepseek-tts")!;
const voices = spec.voiceIds!;

export const deepseekTtsSchema: Record<string, AdapterExtraFieldSchema> = {
  reuse_llm_key: {
    type: "bool",
    label: "Reuse matching LLM API key",
    labelKey: "api.tts.cloud.extra.reuseLlmKey",
    default: true,
  },
  api_key: {
    type: "str",
    label: "DeepSeek API Key",
    secret: true,
    labelKey: "api.tts.cloud.extra.apiKey",
    default: "",
  },
  voice: {
    type: "str",
    label: "Default voice",
    labelKey: "api.tts.cloud.extra.voice",
    choices: [...voices],
    default: voices[0],
    choiceLabelKeys: { stella: "api.tts.deepseek.stella", tide: "api.tts.deepseek.tide" },
  },
  character_voices: {
    type: "str",
    label: "Per-character Voice IDs",
    default: "",
    labelKey: "api.tts.cloud.extra.characterVoices",
    descriptionKey: "api.tts.cloud.extra.characterVoicesDesc",
  },
  filter_markdown: {
    type: "bool",
    label: "Strip Markdown",
    labelKey: "api.tts.deepseek.filterMarkdown",
    default: true,
  },
  base_url: {
    type: "str",
    label: "API Base URL",
    labelKey: "api.tts.cloud.extra.baseUrl",
    default: spec.defaultCloudBaseUrl,
  },
};
