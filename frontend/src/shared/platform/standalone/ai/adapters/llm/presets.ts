import {
  LLM_PROVIDER_SPECS,
  getLlmProviderSpec,
  type LlmBrowserCors,
  type LlmProviderSpec,
} from "../../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../../i18n/runtimeLanguage";

export interface LlmProviderPreset {
  provider: string;
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  browserCors: LlmBrowserCors;
  dropRepetitionPenalty?: boolean;
  dropFrequencyPresenceOnReasoning?: boolean;
}

function buildLlmProviderPreset(spec: LlmProviderSpec): LlmProviderPreset {
  const defaultModel = spec.placeholderModel || spec.defaultModels[0] || "";
  const suggestedModels = spec.defaultModels.includes(defaultModel)
    ? [...spec.defaultModels]
    : defaultModel
      ? [defaultModel, ...spec.defaultModels]
      : [...spec.defaultModels];
  const labelKey = spec.standaloneLabelKey ?? spec.labelKey;
  const preset: LlmProviderPreset = {
    provider: spec.id,
    label: labelKey ? translateRuntimeMessage(labelKey) : (spec.label ?? spec.id),
    defaultBaseUrl: spec.defaultBaseUrl,
    defaultModel,
    suggestedModels,
    browserCors: spec.browserCors,
    ...(spec.dropRepetitionPenalty ? { dropRepetitionPenalty: true } : {}),
    ...(spec.dropFrequencyPresenceOnReasoning ? { dropFrequencyPresenceOnReasoning: true } : {}),
  };
  if (labelKey) {
    Object.defineProperty(preset, "label", {
      enumerable: true,
      get: () => translateRuntimeMessage(labelKey),
    });
  }
  return preset;
}

export const LLM_PROVIDER_PRESETS: Record<string, LlmProviderPreset> = Object.fromEntries(
  LLM_PROVIDER_SPECS.map((spec) => [spec.id, buildLlmProviderPreset(spec)]),
);

export function getLlmProviderPreset(provider: string): LlmProviderPreset {
  const key = provider.trim();
  const matched = key ? getLlmProviderSpec(key) : undefined;
  if (matched) {
    return LLM_PROVIDER_PRESETS[matched.id];
  }
  const fallback = LLM_PROVIDER_PRESETS.ChatGPT;
  return {
    provider: key || fallback.provider,
    label: key || "OpenAI Compatible",
    defaultBaseUrl: fallback.defaultBaseUrl,
    defaultModel: fallback.defaultModel,
    suggestedModels: [fallback.defaultModel],
    browserCors: "supported",
    dropRepetitionPenalty: true,
  };
}

export function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes("reasoner") || m.includes("deepseek-r1") || /(?:^|[/-])o[134](?:-|$)/.test(m) || m.includes("qwq");
}

export function filterUnsupportedSamplingParams(
  provider: string,
  model: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const preset = getLlmProviderPreset(provider);
  const next = { ...payload };
  if (preset.dropRepetitionPenalty) {
    delete next.repetition_penalty;
  }
  if (isReasoningModel(model)) {
    delete next.presence_penalty;
    delete next.frequency_penalty;
    delete next.repetition_penalty;
    if (/^o[134]/.test(model.toLowerCase())) {
      delete next.temperature;
    }
  }
  return next;
}
