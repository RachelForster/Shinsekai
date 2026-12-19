import { describe, expect, it } from "vitest";

import {
  ASR_COMPUTE_TYPES,
  ASR_PROVIDER_SPECS,
  ASR_WHISPER_MODEL_PRESETS,
  BUILTIN_TTS_SERVER_URLS,
  DEFAULT_ASR_PROVIDER,
  LLM_PROVIDER_SPECS,
  T2I_DEFAULTS,
  T2I_PROVIDER_SPECS,
  TTS_PROVIDER_SPECS,
  VISION_NON_REMOTE_PROVIDERS,
  VISION_PROVIDER_SPECS,
  VOSK_DEFAULT_MODEL_PATH,
  asrProviderSupportsWhisperModel,
  getAsrProviderSpec,
  getLlmProviderSpec,
  getT2iProviderSpec,
  getTtsProviderSpec,
  getVisionProviderSpec,
  isCloudT2iSlug,
  isCloudTtsSlug,
  isManagedCloudTtsSlug,
  isRemoteVisionProviderSlug,
  isServerConfigTtsSlug,
  llmProviderRequiresApiKeyFromSpec,
  normalizeAsrProviderSlug,
  normalizeTtsProviderSlug,
  requiresTtsWorkPathSlug,
  supportsTtsWorkPathSlug,
  visionProviderRequiresApiKeyFromSpec,
} from "../../../shared/config/providerSpecs";
import { frontendMessages, isMessageKey } from "../../../shared/i18n/messages";
import { LLM_PROVIDER_PRESETS } from "../../../shared/platform/standalone/ai/adapters/llm/presets";

describe("shared provider specs", () => {
  it("resolves provider specs case-insensitively and preserves empty TTS defaults", () => {
    expect(getLlmProviderSpec("ollama")?.requiresApiKey).toBe(false);
    expect(getLlmProviderSpec("ollama")?.placeholderModel).toBe("qwen2.5:7b");
    expect(getLlmProviderSpec("Deepseek")?.defaultBaseUrl).toBe("https://api.deepseek.com/v1");
    expect(getLlmProviderSpec("")).toBeUndefined();
    expect(llmProviderRequiresApiKeyFromSpec("Ollama")).toBe(false);
    expect(llmProviderRequiresApiKeyFromSpec("Deepseek")).toBe(true);

    expect(getVisionProviderSpec("OLLAMA")?.llmProvider).toBe("Ollama");
    expect(visionProviderRequiresApiKeyFromSpec("ollama")).toBe(false);
    expect(visionProviderRequiresApiKeyFromSpec("gemini")).toBe(true);
    expect(VISION_NON_REMOTE_PROVIDERS).toEqual(["auto", "moondream"]);
    expect(isRemoteVisionProviderSlug("auto")).toBe(false);
    expect(isRemoteVisionProviderSlug("moondream")).toBe(false);
    expect(isRemoteVisionProviderSlug("chatgpt")).toBe(true);
    expect(isRemoteVisionProviderSlug("ollama")).toBe(true);
    expect(isRemoteVisionProviderSlug("")).toBe(false);

    expect(getT2iProviderSpec("SiliconFlow")?.inheritsLlmBaseUrl).toBe(true);
    expect(getT2iProviderSpec("minimax")?.llmProvider).toBe("");
    expect(isCloudT2iSlug("siliconflow")).toBe(true);
    expect(isCloudT2iSlug("comfyui")).toBe(false);
    expect(T2I_DEFAULTS.defaultProvider).toBe("comfyui");
    expect(T2I_DEFAULTS.defaultCloudProvider).toBe("openai");
    expect(T2I_DEFAULTS.defaultApiUrl).toBe("http://127.0.0.1:8188");

    expect(DEFAULT_ASR_PROVIDER).toBe("sherpa_onnx");
    expect(normalizeAsrProviderSlug("")).toBe("sherpa_onnx");
    expect(normalizeAsrProviderSlug("sherpa")).toBe("sherpa_onnx");
    expect(normalizeAsrProviderSlug("sherpa-onnx")).toBe("sherpa_onnx");
    expect(normalizeAsrProviderSlug("whisper")).toBe("faster_whisper");
    expect(normalizeAsrProviderSlug("realtimestt")).toBe("realtime_stt");
    expect(normalizeAsrProviderSlug("funasr_wss")).toBe("funasr_wss");
    expect(getAsrProviderSpec("vosk")?.defaultModelPath).toBe(VOSK_DEFAULT_MODEL_PATH);
    expect(asrProviderSupportsWhisperModel("faster_whisper")).toBe(true);
    expect(asrProviderSupportsWhisperModel("realtime_stt")).toBe(true);
    expect(asrProviderSupportsWhisperModel("vosk")).toBe(false);
    expect(ASR_PROVIDER_SPECS.length).toBeGreaterThanOrEqual(4);
    expect(ASR_WHISPER_MODEL_PRESETS).toContain("small");
    expect(ASR_COMPUTE_TYPES).toContain("int8");

    expect(normalizeTtsProviderSlug("")).toBe("none");
    expect(normalizeTtsProviderSlug("", "gpt-sovits")).toBe("gpt-sovits");
    expect(normalizeTtsProviderSlug("OFF")).toBe("none");
    expect(normalizeTtsProviderSlug("llama-tts")).toBe("qwen3-tts-gguf");
    expect(getTtsProviderSpec("none")).toBeUndefined();
    expect(getTtsProviderSpec("openai")?.id).toBe("openai-tts");
  });

  it("exposes consistent TTS capability predicates and server URLs", () => {
    expect(BUILTIN_TTS_SERVER_URLS.has("http://127.0.0.1:9880")).toBe(true);
    expect(BUILTIN_TTS_SERVER_URLS.has("http://127.0.0.1:9882")).toBe(true);

    expect(isCloudTtsSlug("siliconflow-tts")).toBe(true);
    expect(isCloudTtsSlug("cosyvoice")).toBe(true);
    expect(isCloudTtsSlug("kaggle-gpt-sovits")).toBe(true);
    expect(isCloudTtsSlug("browser-speech")).toBe(true);
    expect(isManagedCloudTtsSlug("cosyvoice")).toBe(false);
    expect(isManagedCloudTtsSlug("openai-tts")).toBe(true);

    expect(isServerConfigTtsSlug("kaggle-gpt-sovits")).toBe(true);
    expect(requiresTtsWorkPathSlug("gpt-sovits")).toBe(true);
    expect(requiresTtsWorkPathSlug("qwen3-tts-gguf")).toBe(false);
    expect(supportsTtsWorkPathSlug("qwen3-tts-gguf")).toBe(true);
    expect(supportsTtsWorkPathSlug("kaggle-gpt-sovits")).toBe(false);
    expect(supportsTtsWorkPathSlug("unknown-plugin")).toBe(false);

    for (const spec of TTS_PROVIDER_SPECS) {
      expect(isCloudTtsSlug(spec.id)).toBe(spec.isCloud);
      expect(isManagedCloudTtsSlug(spec.id)).toBe(spec.isManagedCloud);
      expect(isServerConfigTtsSlug(spec.id)).toBe(spec.usesSharedServer);
      expect(requiresTtsWorkPathSlug(spec.id)).toBe(spec.requiresWorkPath);
      expect(supportsTtsWorkPathSlug(spec.id)).toBe(spec.supportsWorkPath);
    }
  });

  it("validates every i18n key referenced by generated provider specs", () => {
    const enMessages = frontendMessages.en;

    for (const spec of LLM_PROVIDER_SPECS) {
      expect(spec.placeholderModel).toBeTruthy();
      const preset = LLM_PROVIDER_PRESETS[spec.id];
      expect(preset).toBeDefined();
      expect(preset.defaultBaseUrl).toBe(spec.defaultBaseUrl);
      expect(preset.label).toBeTruthy();
      expect(preset.defaultModel).toBeTruthy();
      if (spec.labelKey) {
        expect(isMessageKey(spec.labelKey)).toBe(true);
        expect(enMessages[spec.labelKey]).toBeTruthy();
      }
      if (spec.standaloneLabelKey) {
        expect(isMessageKey(spec.standaloneLabelKey)).toBe(true);
        expect(enMessages[spec.standaloneLabelKey]).toBeTruthy();
      }
    }

    for (const spec of VISION_PROVIDER_SPECS) {
      expect(getLlmProviderSpec(spec.llmProvider)).toBeDefined();
    }

    for (const spec of T2I_PROVIDER_SPECS) {
      if (spec.labelKey) {
        expect(isMessageKey(spec.labelKey)).toBe(true);
        expect(enMessages[spec.labelKey]).toBeTruthy();
      }
    }

    const serverFieldSuffixes = [
      "pathDesc",
      "pathLabel",
      "pathPlaceholder",
      "urlDesc",
      "urlLabel",
      "urlPlaceholder",
    ] as const;

    for (const spec of TTS_PROVIDER_SPECS) {
      expect(isMessageKey(spec.labelKey)).toBe(true);
      expect(enMessages[spec.labelKey]).toBeTruthy();

      if (spec.pathDisabledReasonKey) {
        expect(isMessageKey(spec.pathDisabledReasonKey)).toBe(true);
        expect(enMessages[spec.pathDisabledReasonKey]).toBeTruthy();
      }

      for (const suffix of serverFieldSuffixes) {
        const key = `ops.api.tts.${spec.serverCopyPrefix}.${suffix}`;
        expect(isMessageKey(key), `Missing i18n key ${key}`).toBe(true);
        if (isMessageKey(key)) {
          expect(enMessages[key]).toBeTruthy();
        }
      }
    }
  });
});
