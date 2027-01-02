import { isManagedCloudTtsSlug, TTS_PROVIDER_SPECS } from "../../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../../i18n/runtimeLanguage";
import type { AdapterCatalog, AdapterOption } from "../../../slices/configTypes";
import { getRuntimeTarget, type RuntimeTarget } from "../../../runtimeTarget";
import { claudeLlmAdapter } from "./llm/claudeAdapter";
import { openaiCompatibleLlmAdapter } from "./llm/openaiCompatibleAdapter";
import { LLM_PROVIDER_PRESETS } from "./llm/presets";
import { resolveStandaloneTtsProviderSlug } from "./tts/migration";
import type { StandaloneLlmAdapter, StandaloneTtsAdapter } from "./types";

function isStandaloneTtsAdapter(candidate: unknown): candidate is StandaloneTtsAdapter {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const adapter = candidate as Partial<StandaloneTtsAdapter>;
  return (
    typeof adapter.id === "string" &&
    adapter.id.length > 0 &&
    typeof adapter.synthesize === "function" &&
    typeof adapter.browserCors === "string"
  );
}

function discoverStandaloneTtsAdapters(): StandaloneTtsAdapter[] {
  const modules = import.meta.glob<Record<string, unknown>>("./tts/*Adapter.ts", { eager: true });
  const byId = new Map<string, StandaloneTtsAdapter>();
  for (const mod of Object.values(modules)) {
    for (const value of Object.values(mod)) {
      if (!isStandaloneTtsAdapter(value)) {
        continue;
      }
      if (byId.has(value.id)) {
        throw new Error(`Duplicate standalone TTS adapter id: ${value.id}`);
      }
      byId.set(value.id, value);
    }
  }
  const specOrder = new Map(TTS_PROVIDER_SPECS.map((spec, index) => [spec.id, index]));
  return [...byId.values()].sort((a, b) => {
    const orderA = specOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const orderB = specOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return orderA !== orderB ? orderA - orderB : a.id.localeCompare(b.id);
  });
}

export const STANDALONE_LLM_ADAPTERS: StandaloneLlmAdapter[] = [claudeLlmAdapter, openaiCompatibleLlmAdapter];

export const STANDALONE_TTS_ADAPTERS: StandaloneTtsAdapter[] = discoverStandaloneTtsAdapters();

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
