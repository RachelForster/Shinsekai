import {
  LLM_PROVIDER_DOUBAO,
  LLM_PROVIDER_GROQ,
  LLM_PROVIDER_LOCAL_GGUF,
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
  { labelKey: "domain.llmProvider.localGguf", value: LLM_PROVIDER_LOCAL_GGUF },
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
  [LLM_PROVIDER_LOCAL_GGUF]: "http://127.0.0.1:8091/v1",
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

export function withCurrentOption(options: Array<{ label: string; value: string }>, currentValue: string) {
  const cleanValue = String(currentValue || "").trim();
  if (!cleanValue || options.some((option) => option.value === cleanValue)) {
    return options;
  }
  return [...options, { label: cleanValue, value: cleanValue }];
}
