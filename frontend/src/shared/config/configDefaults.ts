import rawConfigDefaults from "./generatedConfigDefaults.json";
import type { ApiConfig, SystemConfig, SystemRemoteAccessConfig } from "./generatedConfigTypes";

export const DEFAULT_API_CONFIG: Readonly<ApiConfig> = rawConfigDefaults.apiConfig;
export const DEFAULT_SYSTEM_CONFIG: Readonly<SystemConfig> = rawConfigDefaults.systemConfig as SystemConfig;
export const DEFAULT_SYSTEM_REMOTE_ACCESS_CONFIG: Readonly<SystemRemoteAccessConfig> = rawConfigDefaults.remoteAccess;
export const API_CONFIG_BOUNDS = rawConfigDefaults.apiBounds;
/** Model tiers of the routing window (`LLM_TIERS` in `config/models/llm_routing.py`). */
export const LLM_TIER_DEFAULTS = rawConfigDefaults.llmTiers;
