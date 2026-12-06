import {
  LLM_PROVIDER_GROQ,
  LLM_PROVIDER_LOCAL_GGUF,
  LLM_PROVIDER_MODELSCOPE,
  LLM_PROVIDER_SILICONFLOW,
  LLM_PROVIDER_ZHIPU,
} from "../../shared/constants";
import type { FrontendLanguage, MessageKey } from "../../shared/i18n/messages";
import { GGUF_PERCEPTION_MODEL } from "../../shared/platform/perceptionModel";
import { llmDefaultBaseUrls } from "./providerOptions";

export type LlmQuickPresetRegion = "cn" | "global";

export interface LlmQuickPreset {
  id: string;
  region: LlmQuickPresetRegion | "local";
  provider: string;
  baseUrl: string;
  model: string;
  titleKey: MessageKey;
  badgeKey: MessageKey;
  descKey: MessageKey;
  docsUrl?: string;
  requiresApiKey: boolean;
}

export interface LlmQuickPresetGroup {
  id: LlmQuickPresetRegion;
  labelKey: MessageKey;
  presets: readonly LlmQuickPreset[];
}

export const LOCAL_GGUF_PRESET: LlmQuickPreset = {
  badgeKey: "api.llm.localGguf.badge",
  baseUrl: llmDefaultBaseUrls[LLM_PROVIDER_LOCAL_GGUF],
  descKey: "api.llm.localGguf.desc",
  id: "local-gguf",
  model: GGUF_PERCEPTION_MODEL,
  provider: LLM_PROVIDER_LOCAL_GGUF,
  region: "local",
  requiresApiKey: false,
  titleKey: "api.llm.localGguf.title",
};

export const CN_FREE_LLM_PRESETS: readonly LlmQuickPreset[] = [
  {
    badgeKey: "api.llm.quickPresets.freeBadge",
    baseUrl: llmDefaultBaseUrls[LLM_PROVIDER_ZHIPU],
    descKey: "api.llm.quickPresets.zhipuDesc",
    docsUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    id: "zhipu-flash",
    model: "glm-4-flash",
    provider: LLM_PROVIDER_ZHIPU,
    region: "cn",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.zhipuTitle",
  },
  {
    badgeKey: "api.llm.quickPresets.freeQuotaBadge",
    baseUrl: llmDefaultBaseUrls[LLM_PROVIDER_MODELSCOPE],
    descKey: "api.llm.quickPresets.modelscopeDesc",
    docsUrl: "https://modelscope.cn/my/myaccesstoken",
    id: "modelscope-free",
    model: "Qwen/Qwen2.5-72B-Instruct",
    provider: LLM_PROVIDER_MODELSCOPE,
    region: "cn",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.modelscopeTitle",
  },
  {
    badgeKey: "api.llm.quickPresets.freeModelBadge",
    baseUrl: llmDefaultBaseUrls[LLM_PROVIDER_SILICONFLOW],
    descKey: "api.llm.quickPresets.siliconflowDesc",
    docsUrl: "https://cloud.siliconflow.cn/account/ak",
    id: "siliconflow-free",
    model: "Qwen/Qwen2.5-7B-Instruct",
    provider: LLM_PROVIDER_SILICONFLOW,
    region: "cn",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.siliconflowTitle",
  },
];

export const GLOBAL_FREE_LLM_PRESETS: readonly LlmQuickPreset[] = [
  {
    badgeKey: "api.llm.quickPresets.freeBadge",
    baseUrl: llmDefaultBaseUrls.Gemini,
    descKey: "api.llm.quickPresets.geminiDesc",
    docsUrl: "https://aistudio.google.com/apikey",
    id: "gemini-free",
    model: "gemini-2.5-flash",
    provider: "Gemini",
    region: "global",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.geminiTitle",
  },
  {
    badgeKey: "api.llm.quickPresets.freeRouterBadge",
    baseUrl: llmDefaultBaseUrls.OpenRouter,
    descKey: "api.llm.quickPresets.openrouterDesc",
    docsUrl: "https://openrouter.ai/keys",
    id: "openrouter-free",
    model: "openrouter/free",
    provider: "OpenRouter",
    region: "global",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.openrouterTitle",
  },
  {
    badgeKey: "api.llm.quickPresets.freeBadge",
    baseUrl: llmDefaultBaseUrls[LLM_PROVIDER_GROQ],
    descKey: "api.llm.quickPresets.groqDesc",
    docsUrl: "https://console.groq.com/keys",
    id: "groq-free",
    model: "llama-3.3-70b-versatile",
    provider: LLM_PROVIDER_GROQ,
    region: "global",
    requiresApiKey: true,
    titleKey: "api.llm.quickPresets.groqTitle",
  },
];

export function getOrderedLlmQuickPresetGroups(language: FrontendLanguage): readonly LlmQuickPresetGroup[] {
  const cnGroup: LlmQuickPresetGroup = {
    id: "cn",
    labelKey: "api.llm.quickPresets.regionCn",
    presets: CN_FREE_LLM_PRESETS,
  };
  const globalGroup: LlmQuickPresetGroup = {
    id: "global",
    labelKey: "api.llm.quickPresets.regionGlobal",
    presets: GLOBAL_FREE_LLM_PRESETS,
  };
  return language === "zh_CN" ? [cnGroup, globalGroup] : [globalGroup, cnGroup];
}

function normalizeUrl(url: string): string {
  return String(url || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase();
}

export function matchesLlmQuickPreset(
  preset: Pick<LlmQuickPreset, "provider" | "baseUrl" | "model">,
  current: { provider: string; baseUrl: string; model: string },
): boolean {
  return (
    preset.provider.trim().toLowerCase() === current.provider.trim().toLowerCase() &&
    normalizeUrl(preset.baseUrl) === normalizeUrl(current.baseUrl) &&
    preset.model.trim() === current.model.trim()
  );
}
