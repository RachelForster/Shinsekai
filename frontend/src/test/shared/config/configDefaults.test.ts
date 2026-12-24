import { describe, expect, it } from "vitest";

import {
  API_CONFIG_BOUNDS,
  DEFAULT_API_CONFIG,
  DEFAULT_SYSTEM_CONFIG,
  DEFAULT_SYSTEM_REMOTE_ACCESS_CONFIG,
} from "../../../shared/config/configDefaults";
import { PERCEPTION_BOUNDS, PERCEPTION_DEFAULTS } from "../../../shared/config/perceptionDefaults";
import { sampleConfig } from "../../../shared/platform/sampleData";

describe("generated config defaults", () => {
  it("exposes Python Pydantic defaults for ApiConfig, SystemConfig, and RemoteAccessConfig", () => {
    expect(DEFAULT_API_CONFIG.llm_provider).toBe("Deepseek");
    expect(DEFAULT_API_CONFIG.tts_provider).toBe("gpt-sovits");
    expect(DEFAULT_API_CONFIG.compact_threshold).toBe(0.4);
    expect(DEFAULT_API_CONFIG.compact_target_ratio).toBe(0.3);

    expect(DEFAULT_SYSTEM_CONFIG.chat_ui_runtime_mode).toBe("react");
    expect(DEFAULT_SYSTEM_CONFIG.ui_language).toBe("zh_CN");
    expect(DEFAULT_SYSTEM_CONFIG.remote_access).toEqual(DEFAULT_SYSTEM_REMOTE_ACCESS_CONFIG);
    expect(DEFAULT_SYSTEM_REMOTE_ACCESS_CONFIG.custom_relay_quic_port).toBe(7842);
  });

  it("derives PERCEPTION_DEFAULTS and PERCEPTION_BOUNDS from generated config defaults", () => {
    expect(PERCEPTION_DEFAULTS).toEqual({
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
    });
    expect(PERCEPTION_DEFAULTS.reflexEnabled).toBe(false);

    expect(PERCEPTION_BOUNDS).toEqual({
      captureIntervalSec: API_CONFIG_BOUNDS.perception_capture_interval_sec,
      diffThreshold: API_CONFIG_BOUNDS.perception_diff_threshold,
      frameMaxSide: API_CONFIG_BOUNDS.perception_frame_max_side,
      intervalSec: API_CONFIG_BOUNDS.perception_interval_sec,
      ocrIntervalSec: API_CONFIG_BOUNDS.perception_ocr_interval_sec,
      proactiveCooldownSec: API_CONFIG_BOUNDS.perception_proactive_cooldown_sec,
      reflexCooldownSec: API_CONFIG_BOUNDS.perception_reflex_cooldown_sec,
      salienceThreshold: API_CONFIG_BOUNDS.perception_salience_threshold,
    });
  });

  it("inherits generated defaults in sampleConfig with preview-specific overrides", () => {
    expect(sampleConfig.api_config).toEqual({
      ...DEFAULT_API_CONFIG,
      llm_api_key: { Deepseek: "" },
      llm_base_url: "https://api.deepseek.com/v1",
      llm_base_urls: { Deepseek: "https://api.deepseek.com/v1" },
    });

    expect(sampleConfig.system_config).toEqual({
      ...DEFAULT_SYSTEM_CONFIG,
      huggingface_cache_dir: "./data/cache/huggingface",
    });
  });
});
