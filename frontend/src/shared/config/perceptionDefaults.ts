/** Canonical frontend defaults and numeric bounds aligned 1-to-1 with backend `ApiConfig`. */

export const PERCEPTION_PROBE_FALLBACK_API_KEY = "EMPTY";

export const PERCEPTION_DEFAULTS = {
  apiKey: "",
  baseUrl: "http://127.0.0.1:8091/v1",
  captureIntervalSec: 0.5,
  diffThreshold: 0.06,
  frameMaxSide: 512,
  intervalSec: 2,
  model: "Qwen/Qwen3-VL-2B-Instruct",
  ocrIntervalSec: 1,
  proactiveCooldownSec: 25,
  reflexCooldownSec: 15,
  salienceThreshold: 0.85,
} as const;

export const PERCEPTION_BOUNDS = {
  captureIntervalSec: { max: 5, min: 0.2 },
  diffThreshold: { max: 0.5, min: 0 },
  frameMaxSide: { max: 1280, min: 256 },
  intervalSec: { max: 30, min: 0.5 },
  ocrIntervalSec: { max: 10, min: 0.5 },
  proactiveCooldownSec: { max: 600, min: 3 },
  reflexCooldownSec: { max: 60, min: 0.5 },
  salienceThreshold: { max: 1, min: 0.1 },
} as const;
