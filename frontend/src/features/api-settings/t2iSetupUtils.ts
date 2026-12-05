import {
  CLOUD_T2I_LLM_PROVIDER_MAP,
  CLOUD_T2I_PROVIDERS,
  t2iProviderOptions,
  withCurrentOption,
} from "../../entities/config/providerOptions";
import type { AdapterCatalog, AdapterExtraFieldSchema, ApiConfig } from "../../entities/config/types";
import { LLM_PROVIDER_DOUBAO, LLM_PROVIDER_SILICONFLOW } from "../../shared/constants";
import { resolveFormOptionLabel } from "../../shared/form-schema";
import { formatT2iProviderLabel, translateRuntimeMessage, type TranslateFn } from "../../shared/i18n";

export const DEFAULT_T2I_PROVIDER = "comfyui";
export const DEFAULT_CLOUD_T2I_PROVIDER = "openai";
export const DEFAULT_T2I_API_URL = "http://127.0.0.1:8188";
export const DEFAULT_T2I_PROMPT_NODE_ID = "6";
export const DEFAULT_T2I_OUTPUT_NODE_ID = "9";

const PRIMARY_CLOUD_T2I_KEYS = new Set([
  "api_key",
  "reuse_llm_key",
  "base_url",
  "model",
  "edit_model",
  "size",
  "aspect_ratio",
  "image_size",
]);

const CLOUD_T2I_KEY_ALIASES: Record<string, string[]> = {
  doubao: [LLM_PROVIDER_DOUBAO, "Doubao"],
  gemini: ["Gemini"],
  minimax: ["MiniMax"],
  openai: ["ChatGPT", "OpenAI"],
  siliconflow: [LLM_PROVIDER_SILICONFLOW, "SiliconFlow"],
};

const defaultT2iTranslator: TranslateFn = (key, values) => translateRuntimeMessage(key, values);

export type T2iSetupMode = "cloud" | "custom" | "local" | "skip";

export function isCloudT2iProvider(provider: string): boolean {
  return (CLOUD_T2I_PROVIDERS as readonly string[]).includes(
    String(provider || "")
      .trim()
      .toLowerCase(),
  );
}

export function t2iInheritedLlmProvider(provider: string): string {
  return (
    CLOUD_T2I_LLM_PROVIDER_MAP[
      String(provider || "")
        .trim()
        .toLowerCase()
    ] ?? ""
  );
}

export function resolveT2iExtraConfig(
  config: Pick<ApiConfig, "t2i_extra_configs"> | { t2i_extra_configs?: Record<string, Record<string, unknown>> },
  provider: string,
): Record<string, unknown> {
  const map = config.t2i_extra_configs ?? {};
  const clean = String(provider || "").trim();
  if (!clean) return {};
  if (map[clean]) return map[clean];
  const lower = clean.toLowerCase();
  if (map[lower]) return map[lower];
  const matched = Object.entries(map).find(([key]) => key.trim().toLowerCase() === lower);
  return matched?.[1] ?? {};
}

export function effectiveCloudT2iApiKey(
  config: {
    llm_api_key?: Record<string, string>;
    t2i_extra_configs?: Record<string, Record<string, unknown>>;
  },
  provider: string,
): string {
  const slug = String(provider || "")
    .trim()
    .toLowerCase();
  const extra = resolveT2iExtraConfig(config, slug);
  const explicitKey = typeof extra.api_key === "string" ? extra.api_key.trim() : "";
  if (explicitKey) {
    return explicitKey;
  }

  const reuseLlmKey = extra.reuse_llm_key !== false;
  if (!reuseLlmKey) {
    return "";
  }

  const keys = config.llm_api_key ?? {};
  const aliases = CLOUD_T2I_KEY_ALIASES[slug] ?? [];
  for (const alias of aliases) {
    const candidate = typeof keys[alias] === "string" ? keys[alias].trim() : "";
    if (candidate) {
      return candidate;
    }
  }
  const loweredAliases = new Set(aliases.map((alias) => alias.toLowerCase()));
  for (const [key, value] of Object.entries(keys)) {
    if (loweredAliases.has(key.trim().toLowerCase())) {
      const candidate = typeof value === "string" ? value.trim() : "";
      if (candidate) {
        return candidate;
      }
    }
  }
  return "";
}

export function splitCloudT2iSchema(schema: Record<string, AdapterExtraFieldSchema>): {
  advancedSchema: Record<string, AdapterExtraFieldSchema>;
  primarySchema: Record<string, AdapterExtraFieldSchema>;
} {
  const primarySchema: Record<string, AdapterExtraFieldSchema> = {};
  const advancedSchema: Record<string, AdapterExtraFieldSchema> = {};
  for (const [key, field] of Object.entries(schema)) {
    if (PRIMARY_CLOUD_T2I_KEYS.has(key)) {
      primarySchema[key] = field;
    } else {
      advancedSchema[key] = field;
    }
  }
  return { advancedSchema, primarySchema };
}

export function t2iProviderSelectOptions(
  catalog: AdapterCatalog | undefined,
  currentValue: string,
  t: TranslateFn = defaultT2iTranslator,
) {
  const baseOptions = catalog?.t2i?.length
    ? catalog.t2i.map((option) => ({
        label: formatT2iProviderLabel(option.value, t, option.label || option.value),
        value: option.value,
      }))
    : t2iProviderOptions.map((option) => ({
        label: resolveFormOptionLabel(option, t),
        value: option.value,
      }));
  return withCurrentOption(baseOptions, currentValue);
}

export function inferT2iSetupMode(
  config: Pick<ApiConfig, "t2i_api_url" | "t2i_default_workflow_path" | "t2i_provider" | "t2i_work_path">,
): T2iSetupMode {
  const provider = String(config.t2i_provider || DEFAULT_T2I_PROVIDER)
    .trim()
    .toLowerCase();
  if (isCloudT2iProvider(provider)) {
    return "cloud";
  }
  const workflow = String(config.t2i_default_workflow_path || "").trim();
  const workPath = String(config.t2i_work_path || "").trim();
  const url = String(config.t2i_api_url || "")
    .trim()
    .toLowerCase();
  const defaultUrl = !url || url === DEFAULT_T2I_API_URL;
  const defaultProvider = !provider || provider === DEFAULT_T2I_PROVIDER;
  if (!workflow && !workPath && defaultUrl && defaultProvider) {
    return "skip";
  }
  if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/.*)?$/.test(url)) {
    return "local";
  }
  return "custom";
}

export function applyT2iSetupMode(config: ApiConfig, mode: T2iSetupMode): ApiConfig {
  const baseDefaults = {
    t2i_output_node_id: config.t2i_output_node_id || DEFAULT_T2I_OUTPUT_NODE_ID,
    t2i_prompt_node_id: config.t2i_prompt_node_id || DEFAULT_T2I_PROMPT_NODE_ID,
    t2i_provider: config.t2i_provider || DEFAULT_T2I_PROVIDER,
  };
  if (mode === "skip") {
    return {
      ...config,
      ...baseDefaults,
      t2i_api_url: DEFAULT_T2I_API_URL,
      t2i_default_workflow_path: "",
      t2i_output_node_id: DEFAULT_T2I_OUTPUT_NODE_ID,
      t2i_prompt_node_id: DEFAULT_T2I_PROMPT_NODE_ID,
      t2i_provider: DEFAULT_T2I_PROVIDER,
      t2i_work_path: "",
    };
  }
  if (mode === "cloud") {
    const currentProvider = String(config.t2i_provider || "").trim();
    return {
      ...config,
      ...baseDefaults,
      t2i_provider: isCloudT2iProvider(currentProvider) ? currentProvider : DEFAULT_CLOUD_T2I_PROVIDER,
    };
  }
  if (mode === "local") {
    return {
      ...config,
      ...baseDefaults,
      t2i_api_url: inferT2iSetupMode(config) === "local" ? config.t2i_api_url : DEFAULT_T2I_API_URL,
      t2i_provider: DEFAULT_T2I_PROVIDER,
    };
  }
  return {
    ...config,
    ...baseDefaults,
    t2i_api_url: config.t2i_api_url || DEFAULT_T2I_API_URL,
  };
}

export function isT2iReadyForSprites(
  config: Pick<ApiConfig, "t2i_api_url" | "t2i_default_workflow_path" | "t2i_provider"> & {
    llm_api_key?: Record<string, string>;
    t2i_extra_configs?: Record<string, Record<string, unknown>>;
  },
) {
  const provider = String(config.t2i_provider || "")
    .trim()
    .toLowerCase();
  if (!provider) {
    return false;
  }
  if (isCloudT2iProvider(provider)) {
    return Boolean(effectiveCloudT2iApiKey(config, provider));
  }
  const apiUrl = String(config.t2i_api_url || "").trim();
  const workflow = String(config.t2i_default_workflow_path || "").trim();
  if (!apiUrl) {
    return false;
  }
  if (provider === DEFAULT_T2I_PROVIDER) {
    return Boolean(workflow);
  }
  return true;
}
