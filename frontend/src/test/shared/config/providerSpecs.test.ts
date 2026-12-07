import { describe, expect, it } from "vitest";

import {
  BUILTIN_TTS_SERVER_URLS,
  LLM_PROVIDER_SPECS,
  T2I_PROVIDER_SPECS,
  TTS_PROVIDER_SPECS,
  VISION_PROVIDER_SPECS,
  getLlmProviderSpec,
  getT2iProviderSpec,
  getTtsProviderSpec,
  getVisionProviderSpec,
  isCloudTtsSlug,
  isManagedCloudTtsSlug,
  isMobileAllowedTtsSlug,
  isServerConfigTtsSlug,
  llmProviderRequiresApiKeyFromSpec,
  normalizeTtsProviderSlug,
  requiresTtsWorkPathSlug,
  supportsTtsWorkPathSlug,
  visionProviderRequiresApiKeyFromSpec,
} from "../../../shared/config/providerSpecs";
import { frontendMessages, isMessageKey } from "../../../shared/i18n/messages";

describe("shared provider specs", () => {
  it("resolves provider specs case-insensitively and preserves empty TTS defaults", () => {
    expect(getLlmProviderSpec("ollama")?.requiresApiKey).toBe(false);
    expect(getLlmProviderSpec("Deepseek")?.defaultBaseUrl).toBe("https://api.deepseek.com/v1");
    expect(getLlmProviderSpec("")).toBeUndefined();
    expect(llmProviderRequiresApiKeyFromSpec("Ollama")).toBe(false);
    expect(llmProviderRequiresApiKeyFromSpec("Deepseek")).toBe(true);

    expect(getVisionProviderSpec("OLLAMA")?.llmProvider).toBe("Ollama");
    expect(visionProviderRequiresApiKeyFromSpec("ollama")).toBe(false);
    expect(visionProviderRequiresApiKeyFromSpec("gemini")).toBe(true);

    expect(getT2iProviderSpec("SiliconFlow")?.inheritsLlmBaseUrl).toBe(true);
    expect(getT2iProviderSpec("minimax")?.llmProvider).toBe("");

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
    expect(isCloudTtsSlug("browser-speech")).toBe(true);
    expect(isManagedCloudTtsSlug("cosyvoice")).toBe(false);
    expect(isManagedCloudTtsSlug("openai-tts")).toBe(true);
    expect(isMobileAllowedTtsSlug("none")).toBe(true);
    expect(isMobileAllowedTtsSlug("")).toBe(true);
    expect(isMobileAllowedTtsSlug("siliconflow-tts")).toBe(true);
    expect(isMobileAllowedTtsSlug("elevenlabs-tts")).toBe(true);
    expect(isMobileAllowedTtsSlug("cosyvoice")).toBe(false);
    expect(isMobileAllowedTtsSlug("browser-speech")).toBe(false);
    expect(isMobileAllowedTtsSlug("gpt-sovits-api")).toBe(false);
    expect(isMobileAllowedTtsSlug("kaggle-gpt-sovits")).toBe(false);
    expect(isMobileAllowedTtsSlug("gpt-sovits")).toBe(false);

    expect(isServerConfigTtsSlug("kaggle-gpt-sovits")).toBe(true);
    expect(requiresTtsWorkPathSlug("gpt-sovits")).toBe(true);
    expect(requiresTtsWorkPathSlug("qwen3-tts-gguf")).toBe(false);
    expect(supportsTtsWorkPathSlug("qwen3-tts-gguf")).toBe(true);
    expect(supportsTtsWorkPathSlug("kaggle-gpt-sovits")).toBe(false);
    expect(supportsTtsWorkPathSlug("unknown-plugin")).toBe(false);
  });

  it("validates every i18n key referenced by generated provider specs", () => {
    const enMessages = frontendMessages.en;

    for (const spec of LLM_PROVIDER_SPECS) {
      if (spec.labelKey) {
        expect(isMessageKey(spec.labelKey)).toBe(true);
        expect(enMessages[spec.labelKey]).toBeTruthy();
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
