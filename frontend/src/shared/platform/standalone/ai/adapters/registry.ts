import { isManagedCloudTtsSlug } from "../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../i18n/runtimeLanguage";
import type { AdapterCatalog, AdapterOption } from "../../../slices/configTypes";
import { getRuntimeTarget, type RuntimeTarget } from "../../../runtimeTarget";
import { claudeLlmAdapter } from "./llm/claudeAdapter";
import { openaiCompatibleLlmAdapter } from "./llm/openaiCompatibleAdapter";
import { LLM_PROVIDER_PRESETS } from "./llm/presets";
import { browserSpeechTtsAdapter } from "./tts/browserSpeechAdapter";
import { doubaoTtsAdapter } from "./tts/doubaoTtsAdapter";
import { elevenlabsTtsAdapter } from "./tts/elevenlabsTtsAdapter";
import { fishAudioCloudAdapter } from "./tts/fishAudioCloudAdapter";
import { gptSovitsCloudAdapter } from "./tts/gptSovitsCloudAdapter";
import { resolveStandaloneTtsProviderSlug } from "./tts/migration";
import { minimaxTtsAdapter } from "./tts/minimaxTtsAdapter";
import { openaiSpeechTtsAdapter } from "./tts/openaiSpeechAdapter";
import { qwenTtsAdapter } from "./tts/qwenTtsAdapter";
import { siliconflowTtsAdapter } from "./tts/siliconflowTtsAdapter";
import type { StandaloneLlmAdapter, StandaloneTtsAdapter } from "./types";

export const STANDALONE_LLM_ADAPTERS: StandaloneLlmAdapter[] = [claudeLlmAdapter, openaiCompatibleLlmAdapter];

export const STANDALONE_TTS_ADAPTERS: StandaloneTtsAdapter[] = [
  siliconflowTtsAdapter,
  openaiSpeechTtsAdapter,
  doubaoTtsAdapter,
  qwenTtsAdapter,
  minimaxTtsAdapter,
  fishAudioCloudAdapter,
  elevenlabsTtsAdapter,
  gptSovitsCloudAdapter,
  browserSpeechTtsAdapter,
];

export function resolveLlmAdapter(provider: string): StandaloneLlmAdapter {
  for (const adapter of STANDALONE_LLM_ADAPTERS) {
    if (adapter.supportsProvider(provider)) {
      return adapter;
    }
  }
  return openaiCompatibleLlmAdapter;
}

export function resolveTtsAdapter(
  ttsProvider: string,
  extraConfigs?: Record<string, Record<string, unknown>>,
  target: RuntimeTarget = getRuntimeTarget(),
): StandaloneTtsAdapter | null {
  const normalized = resolveStandaloneTtsProviderSlug(ttsProvider, extraConfigs);
  if (!normalized || normalized === "none") {
    return null;
  }
  if (target === "mobile" && !isManagedCloudTtsSlug(normalized)) {
    return null;
  }
  return STANDALONE_TTS_ADAPTERS.find((item) => item.id === normalized) ?? null;
}

export function listRegisteredTtsAdapters(): StandaloneTtsAdapter[] {
  return [...STANDALONE_TTS_ADAPTERS];
}

export function buildStandaloneAdapterCatalog(target: RuntimeTarget): AdapterCatalog {
  const isToyBrowser = target === "toy" || target === "web";
  const visibleTtsAdapters =
    target === "mobile"
      ? STANDALONE_TTS_ADAPTERS.filter((adapter) => isManagedCloudTtsSlug(adapter.id))
      : STANDALONE_TTS_ADAPTERS;

  const ttsOptions: AdapterOption[] = [
    { value: "none", label: translateRuntimeMessage("plat.standalone.tts.noneLabel") },
    ...visibleTtsAdapters.map<AdapterOption>((adapter) => ({
      value: adapter.id,
      label:
        isToyBrowser && adapter.browserCors === "proxy-only"
          ? `${adapter.label} ${translateRuntimeMessage("plat.standalone.tts.corsSuffix")}`
          : adapter.label,
      schema: adapter.schema,
    })),
  ];

  const llmOptions: AdapterOption[] = Object.values(LLM_PROVIDER_PRESETS).map<AdapterOption>((preset) => ({
    value: preset.provider,
    label:
      isToyBrowser && preset.browserCors === "proxy-only"
        ? `${preset.label} ${translateRuntimeMessage("plat.standalone.llmProxySuffix")}`
        : preset.label,
  }));

  return {
    asr: [],
    llm: llmOptions,
    t2i: [],
    tts: ttsOptions,
    vision: [],
  };
}
