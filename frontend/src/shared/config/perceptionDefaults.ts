/** Canonical frontend defaults and numeric bounds derived from backend `ApiConfig`. */

import { API_CONFIG_BOUNDS, DEFAULT_API_CONFIG } from "./configDefaults";

export const PERCEPTION_PROBE_FALLBACK_API_KEY = "EMPTY";

export const PERCEPTION_DEFAULTS = {
  apiKey: DEFAULT_API_CONFIG.perception_api_key,
  baseUrl: DEFAULT_API_CONFIG.perception_base_url,
  captureIntervalSec: DEFAULT_API_CONFIG.perception_capture_interval_sec,
  diffThreshold: DEFAULT_API_CONFIG.perception_diff_threshold,
  frameMaxSide: DEFAULT_API_CONFIG.perception_frame_max_side,
  intervalSec: DEFAULT_API_CONFIG.perception_interval_sec,
  model: DEFAULT_API_CONFIG.perception_model,
  ocrIntervalSec: DEFAULT_API_CONFIG.perception_ocr_interval_sec,
  proactiveCooldownSec: DEFAULT_API_CONFIG.perception_proactive_cooldown_sec,
  reflexCooldownSec: DEFAULT_API_CONFIG.perception_reflex_cooldown_sec,
  reflexEnabled: DEFAULT_API_CONFIG.perception_reflex_enabled,
  salienceThreshold: DEFAULT_API_CONFIG.perception_salience_threshold,
} as const;

export const PERCEPTION_BOUNDS = {
  captureIntervalSec: API_CONFIG_BOUNDS.perception_capture_interval_sec,
  diffThreshold: API_CONFIG_BOUNDS.perception_diff_threshold,
  frameMaxSide: API_CONFIG_BOUNDS.perception_frame_max_side,
  intervalSec: API_CONFIG_BOUNDS.perception_interval_sec,
  ocrIntervalSec: API_CONFIG_BOUNDS.perception_ocr_interval_sec,
  proactiveCooldownSec: API_CONFIG_BOUNDS.perception_proactive_cooldown_sec,
  reflexCooldownSec: API_CONFIG_BOUNDS.perception_reflex_cooldown_sec,
  salienceThreshold: API_CONFIG_BOUNDS.perception_salience_threshold,
} as const;
