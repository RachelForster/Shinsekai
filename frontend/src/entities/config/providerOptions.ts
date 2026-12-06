import {
  LLM_PROVIDER_DOUBAO,
  LLM_PROVIDER_GROQ,
  LLM_PROVIDER_MODELSCOPE,
  LLM_PROVIDER_QWEN,
  LLM_PROVIDER_SILICONFLOW,
  LLM_PROVIDER_ZHIPU,
} from "../../shared/constants";
import type { FormOption } from "../../shared/form-schema";

export const llmProviderOptions: readonly FormOption[] = [
  { label: "Deepseek", value: "Deepseek" },
  { label: "ChatGPT", value: "ChatGPT" },
  { label: "Gemini", value: "Gemini" },
  { label: "Claude", value: "Claude" },
  { labelKey: "domain.llmProvider.doubao", value: LLM_PROVIDER_DOUBAO },
  { labelKey: "domain.llmProvider.qwen", value: LLM_PROVIDER_QWEN },
  { labelKey: "domain.llmProvider.siliconflow", value: LLM_PROVIDER_SILICONFLOW },
  { labelKey: "domain.llmProvider.zhipu", value: LLM_PROVIDER_ZHIPU },
  { labelKey: "domain.llmProvider.modelscope", value: LLM_PROVIDER_MODELSCOPE },
  { label: "Moonshot", value: "Moonshot" },
  { label: "OpenRouter", value: "OpenRouter" },
  { labelKey: "domain.llmProvider.groq", value: LLM_PROVIDER_GROQ },
  { label: "Ollama", value: "Ollama" },
] as const;

export const llmDefaultBaseUrls: Record<string, string> = {
  ChatGPT: "https://api.openai.com/v1",
  Claude: "https://api.anthropic.com/v1",
  Deepseek: "https://api.deepseek.com/v1",
  Gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  [LLM_PROVIDER_DOUBAO]: "https://ark.cn-beijing.volces.com/api/v3",
  [LLM_PROVIDER_QWEN]: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  [LLM_PROVIDER_SILICONFLOW]: "https://api.siliconflow.cn/v1",
  [LLM_PROVIDER_ZHIPU]: "https://open.bigmodel.cn/api/paas/v4",
  [LLM_PROVIDER_MODELSCOPE]: "https://api-inference.modelscope.cn/v1",
  Moonshot: "https://api.moonshot.cn/v1",
  OpenRouter: "https://openrouter.ai/api/v1",
  [LLM_PROVIDER_GROQ]: "https://api.groq.com/openai/v1",
  Ollama: "http://127.0.0.1:11434/v1",
};

export const CLOUD_T2I_PROVIDERS = ["openai", "gemini", "siliconflow", "doubao", "minimax"] as const;

export const CLOUD_T2I_LLM_PROVIDER_MAP: Record<string, string> = {
  doubao: LLM_PROVIDER_DOUBAO,
  gemini: "Gemini",
  openai: "ChatGPT",
  siliconflow: LLM_PROVIDER_SILICONFLOW,
};

export const t2iProviderOptions: readonly FormOption[] = [
  { label: "ComfyUI", value: "comfyui" },
  { label: "Stable Diffusion", value: "stable diffusion" },
  { labelKey: "domain.t2iProvider.openai", value: "openai" },
  { labelKey: "domain.t2iProvider.gemini", value: "gemini" },
  { labelKey: "domain.t2iProvider.siliconflow", value: "siliconflow" },
  { labelKey: "domain.t2iProvider.doubao", value: "doubao" },
  { labelKey: "domain.t2iProvider.minimax", value: "minimax" },
] as const;

export const MANAGED_CLOUD_TTS_PROVIDERS = [
  "openai-tts",
  "siliconflow-tts",
  "qwen-tts",
  "minimax-tts",
  "fish-audio-cloud",
  "elevenlabs-tts",
] as const;

export const CLOUD_TTS_PROVIDERS = [...MANAGED_CLOUD_TTS_PROVIDERS, "cosyvoice", "browser-speech"] as const;

export const CLOUD_TTS_LLM_PROVIDER_MAP: Record<string, string> = {
  cosyvoice: LLM_PROVIDER_QWEN,
  "minimax-tts": "MiniMax",
  "openai-tts": "ChatGPT",
  "qwen-tts": LLM_PROVIDER_QWEN,
  "siliconflow-tts": LLM_PROVIDER_SILICONFLOW,
};

export const LOCAL_SERVER_TTS_PROVIDERS = ["gpt-sovits", "genie-tts", "index-tts"] as const;
export const REMOTE_SERVER_TTS_PROVIDERS = ["kaggle-gpt-sovits"] as const;
export const OPTIONAL_PATH_TTS_PROVIDERS = ["qwen3-tts-gguf", "fish-audio-gguf", "fish-audio-local"] as const;

export const SERVER_CONFIG_TTS_PROVIDERS = [
  ...LOCAL_SERVER_TTS_PROVIDERS,
  ...REMOTE_SERVER_TTS_PROVIDERS,
  ...OPTIONAL_PATH_TTS_PROVIDERS,
] as const;

export const LOCAL_TTS_PROVIDERS = [...SERVER_CONFIG_TTS_PROVIDERS, "gpt-sovits-api"] as const;

const CLOUD_TTS_PROVIDER_SET = new Set<string>(CLOUD_TTS_PROVIDERS);
const MANAGED_CLOUD_TTS_PROVIDER_SET = new Set<string>(MANAGED_CLOUD_TTS_PROVIDERS);
const SERVER_CONFIG_TTS_PROVIDER_SET = new Set<string>(SERVER_CONFIG_TTS_PROVIDERS);

export function isCloudTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return CLOUD_TTS_PROVIDER_SET.has(clean);
}

export function isManagedCloudTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return MANAGED_CLOUD_TTS_PROVIDER_SET.has(clean);
}

export function isServerConfigTtsProviderSlug(provider: string | undefined | null): boolean {
  const clean = String(provider || "")
    .trim()
    .toLowerCase();
  return SERVER_CONFIG_TTS_PROVIDER_SET.has(clean);
}

export const ttsProviderOptions: readonly FormOption[] = [
  { labelKey: "domain.ttsProvider.siliconflow-tts", value: "siliconflow-tts" },
  { labelKey: "domain.ttsProvider.openai-tts", value: "openai-tts" },
  { labelKey: "domain.ttsProvider.qwen-tts", value: "qwen-tts" },
  { labelKey: "domain.ttsProvider.minimax-tts", value: "minimax-tts" },
  { labelKey: "domain.ttsProvider.fish-audio-cloud", value: "fish-audio-cloud" },
  { labelKey: "domain.ttsProvider.elevenlabs-tts", value: "elevenlabs-tts" },
  { labelKey: "domain.ttsProvider.cosyvoice", value: "cosyvoice" },
  { labelKey: "domain.ttsProvider.genie-tts", value: "genie-tts" },
  { labelKey: "domain.ttsProvider.gpt-sovits", value: "gpt-sovits" },
  { labelKey: "domain.ttsProvider.qwen3-tts-gguf", value: "qwen3-tts-gguf" },
  { labelKey: "domain.ttsProvider.fish-audio-gguf", value: "fish-audio-gguf" },
  { labelKey: "domain.ttsProvider.fish-audio-local", value: "fish-audio-local" },
  { labelKey: "domain.ttsProvider.index-tts", value: "index-tts" },
  { labelKey: "domain.ttsProvider.kaggle-gpt-sovits", value: "kaggle-gpt-sovits" },
] as const;

export function withCurrentOption(options: Array<{ label: string; value: string }>, currentValue: string) {
  const cleanValue = String(currentValue || "").trim();
  if (!cleanValue || options.some((option) => option.value === cleanValue)) {
    return options;
  }
  return [...options, { label: cleanValue, value: cleanValue }];
}
