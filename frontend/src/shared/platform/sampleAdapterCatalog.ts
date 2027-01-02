import {
  ASR_PROVIDER_SPECS,
  LLM_PROVIDER_SPECS,
  T2I_PROVIDER_SPECS,
  TTS_PROVIDER_SPECS,
  VISION_NON_REMOTE_PROVIDERS,
  VISION_PROVIDER_SPECS,
} from "../config/providerSpecs";
import { translateRuntimeMessage } from "../i18n/runtimeLanguage";
import { sampleT2iExtraSchemas } from "./sampleT2iCatalog";
import { sampleTtsExtraSchemas } from "./sampleTtsCatalog";
import type { AdapterCatalog, AdapterExtraFieldSchema, AdapterOption } from "./slices/configTypes";

const SAMPLE_LLM_EXTRA_SCHEMAS: Readonly<Record<string, Record<string, AdapterExtraFieldSchema>>> = {
  Deepseek: {
    reasoning_effort: {
      choices: ["high", "max"],
      default: "high",
      label: "Reasoning Effort (reasoning_effort)",
      type: "str",
    },
    thinking_enabled: {
      default: false,
      label: "Thinking Mode",
      type: "bool",
    },
  },
};

const SAMPLE_VISION_EXTRA_SCHEMAS: Readonly<Record<string, Record<string, AdapterExtraFieldSchema>>> = {
  deepseek: {
    detail: {
      choices: ["auto", "low", "high", "original"],
      default: "auto",
      type: "str",
    },
  },
};

function applySpecDefaults(
  schema: Record<string, AdapterExtraFieldSchema>,
  defaults: { baseUrl?: string; model?: string },
): Record<string, AdapterExtraFieldSchema> {
  const next: Record<string, AdapterExtraFieldSchema> = {};
  for (const [key, field] of Object.entries(schema)) {
    next[key] = { ...field };
  }
  if (defaults.baseUrl && next.base_url) {
    next.base_url = { ...next.base_url, default: defaults.baseUrl };
  }
  if (defaults.model && next.model) {
    next.model = { ...next.model, default: defaults.model };
  }
  return next;
}

export function buildSampleAdapterCatalog(): AdapterCatalog {
  const asr: AdapterOption[] = ASR_PROVIDER_SPECS.map((spec) => {
    const schema: Record<string, AdapterExtraFieldSchema> = spec.defaultModelPath
      ? {
          model_path: {
            default: spec.defaultModelPath,
            label: `${spec.label} model path`,
            type: "str",
          },
        }
      : {};
    return {
      label: spec.label,
      schema,
      value: spec.id,
    };
  });

  const llm: AdapterOption[] = LLM_PROVIDER_SPECS.map((spec) => ({
    label: spec.label ?? (spec.labelKey ? translateRuntimeMessage(spec.labelKey) : spec.id),
    schema: applySpecDefaults(SAMPLE_LLM_EXTRA_SCHEMAS[spec.id] ?? {}, {}),
    value: spec.id,
  }));

  const t2i: AdapterOption[] = T2I_PROVIDER_SPECS.map((spec) => ({
    label: spec.catalogLabel || spec.label || spec.id,
    schema: applySpecDefaults(sampleT2iExtraSchemas[spec.id] ?? {}, {
      baseUrl: spec.defaultBaseUrl,
      model: spec.defaultModel,
    }),
    value: spec.id,
  }));

  const tts: AdapterOption[] = [
    { label: translateRuntimeMessage("ops.api.tts.noneOption"), schema: {}, value: "none" },
    ...TTS_PROVIDER_SPECS.filter((spec) => spec.inSelectOptions).map((spec) => ({
      label: translateRuntimeMessage(spec.labelKey),
      schema: applySpecDefaults(sampleTtsExtraSchemas[spec.id] ?? {}, {
        baseUrl: spec.defaultCloudBaseUrl,
        model: spec.defaultModel,
      }),
      value: spec.id,
    })),
  ];

  const vision: AdapterOption[] = [];
  if (VISION_NON_REMOTE_PROVIDERS.includes("auto")) {
    vision.push({
      label: translateRuntimeMessage("api.vision.auto"),
      schema: {},
      value: "auto",
    });
  }
  for (const spec of VISION_PROVIDER_SPECS) {
    vision.push({
      label: `${spec.llmProvider} Vision`,
      schema: applySpecDefaults(SAMPLE_VISION_EXTRA_SCHEMAS[spec.id] ?? {}, {}),
      value: spec.id,
    });
  }
  for (const id of VISION_NON_REMOTE_PROVIDERS) {
    if (id === "auto") continue;
    vision.push({ label: id, schema: {}, value: id });
  }

  return { asr, llm, t2i, tts, vision };
}
