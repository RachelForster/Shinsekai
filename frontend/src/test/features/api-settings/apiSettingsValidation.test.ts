import { describe, expect, it } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { apiSchemaWithAdapterOptions } from "../../../features/api-settings/apiSettingsUtils";
import { validateAndBuildApiSettingsPayload } from "../../../features/api-settings/controllers/apiSettingsValidation";
import { translateMessage, type MessageKey, type MessageValues } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";

const t = (key: MessageKey, values?: MessageValues) => translateMessage("en", key, values);

function validBaseDraft(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    ...structuredClone(sampleConfig.api_config),
    llm_model: { Deepseek: "deepseek-chat" },
    tts_provider: "none",
    ...overrides,
  };
}

function validate(draft: ApiConfig, desktopOnlyHidden = false) {
  return validateAndBuildApiSettingsPayload({
    apiSchema: apiSchemaWithAdapterOptions(sampleConfig.adapter_catalog, draft, t),
    desktopOnlyHidden,
    draft,
    systemDraft: structuredClone(sampleConfig.system_config),
    t,
  });
}

describe("validateAndBuildApiSettingsPayload cloud T2I validation", () => {
  it("blocks saving cloud T2I without an explicit or reusable LLM API key", () => {
    const draft = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      t2i_extra_configs: { openai: { api_key: "", reuse_llm_key: true } },
      t2i_provider: "openai",
    });

    const result = validate(draft);
    expect(result.payload).toBeUndefined();
    expect(result.errorMessage).toBe(t("api.t2i.cloud.required"));
  });

  it("allows saving cloud T2I when reusing a matching LLM API key or providing an explicit key", () => {
    const reused = validBaseDraft({
      llm_api_key: { ChatGPT: "sk-openai-shared", Deepseek: "sk-deepseek" },
      t2i_extra_configs: { openai: { api_key: "", reuse_llm_key: true } },
      t2i_provider: "openai",
    });
    expect(validate(reused).payload?.api.t2i_provider).toBe("openai");

    const explicit = validBaseDraft({
      llm_api_key: { ChatGPT: "sk-openai-shared", Deepseek: "sk-deepseek" },
      t2i_extra_configs: {
        minimax: { api_key: "sk-minimax-explicit", base_url: "https://api.minimaxi.com/v1" },
      },
      t2i_provider: "minimax",
    });
    expect(validate(explicit).payload?.api.t2i_provider).toBe("minimax");
  });

  it("blocks saving cloud T2I when base_url is malformed or contains quotes", () => {
    const quotedUrl = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      t2i_extra_configs: {
        minimax: { api_key: "sk-minimax", base_url: '"https://api.minimaxi.com/v1"' },
      },
      t2i_provider: "minimax",
    });
    expect(validate(quotedUrl).errorMessage).toBe(t("api.t2i.cloud.invalidBaseUrl"));

    const nonHttpUrl = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      t2i_extra_configs: {
        siliconflow: { api_key: "sk-sf", base_url: "ftp://api.siliconflow.cn/v1" },
      },
      t2i_provider: "siliconflow",
    });
    expect(validate(nonHttpUrl).errorMessage).toBe(t("api.t2i.cloud.invalidBaseUrl"));
  });
});

describe("validateAndBuildApiSettingsPayload cloud TTS validation", () => {
  it("blocks saving managed cloud TTS without an explicit or reusable LLM API key", () => {
    const draft = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: { "siliconflow-tts": { api_key: "", reuse_llm_key: true } },
      tts_provider: "siliconflow-tts",
    });

    const result = validate(draft);
    expect(result.payload).toBeUndefined();
    expect(result.errorMessage).toBe(t("api.tts.cloud.required"));
  });

  it("allows saving managed cloud TTS when reusing matching LLM key or providing explicit key", () => {
    const reused = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek", 硅基流动: "sk-sf-shared" },
      tts_extra_configs: { "siliconflow-tts": { api_key: "", reuse_llm_key: true } },
      tts_provider: "siliconflow-tts",
    });
    expect(validate(reused).payload?.api.tts_provider).toBe("siliconflow-tts");

    const explicit = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {
        "fish-audio-cloud": { api_key: "sk-fish-explicit", base_url: "https://api.fish.audio" },
      },
      tts_provider: "fish-audio-cloud",
    });
    expect(validate(explicit).payload?.api.tts_provider).toBe("fish-audio-cloud");
  });

  it("blocks saving managed cloud TTS when base_url is invalid and keeps legacy cosyvoice exempt", () => {
    const quotedUrl = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {
        "elevenlabs-tts": { api_key: "sk-el", base_url: '"https://api.elevenlabs.io/v1"' },
      },
      tts_provider: "elevenlabs-tts",
    });
    expect(validate(quotedUrl).errorMessage).toBe(t("api.tts.cloud.invalidBaseUrl"));

    const cosyvoiceDraft = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {},
      tts_provider: "cosyvoice",
    });
    expect(validate(cosyvoiceDraft).payload?.api.tts_provider).toBe("cosyvoice");
  });

  it("accepts a complete Doubao App ID + Access Key pair instead of an API key", () => {
    const doubaoDraft = (extra: Record<string, unknown>) =>
      validBaseDraft({
        llm_api_key: { Deepseek: "sk-deepseek" },
        tts_extra_configs: { "doubao-tts": { api_key: "", reuse_llm_key: false, ...extra } },
        tts_provider: "doubao-tts",
      });

    expect(validate(doubaoDraft({ access_key: "ak", app_id: "app" })).payload?.api.tts_provider).toBe("doubao-tts");
    expect(validate(doubaoDraft({ access_key: "", app_id: "app" })).errorMessage).toBe(t("api.tts.cloud.required"));
  });

  it("allows keyless loopback endpoints for openai-tts while rejecting keyless remote URLs", () => {
    const loopbackOpenAi = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {
        "openai-tts": { api_key: "", base_url: "http://127.0.0.1:8880/v1", reuse_llm_key: false },
      },
      tts_provider: "openai-tts",
    });
    expect(validate(loopbackOpenAi).payload?.api.tts_provider).toBe("openai-tts");

    const remoteOpenAi = validBaseDraft({
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {
        "openai-tts": { api_key: "", base_url: "https://api.openai.com/v1", reuse_llm_key: false },
      },
      tts_provider: "openai-tts",
    });
    expect(validate(remoteOpenAi).payload).toBeUndefined();
    expect(validate(remoteOpenAi).errorMessage).toBe(t("api.tts.cloud.required"));
  });

  it("blocks hidden local TTS providers on mobile instead of demanding local gpt_sovits_api_path", () => {
    const mobileLocal = validBaseDraft({
      gpt_sovits_api_path: "",
      gpt_sovits_url: "http://127.0.0.1:9880",
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_provider: "gpt-sovits",
    });

    const rejected = validate(mobileLocal, true);
    expect(rejected.payload).toBeUndefined();
    expect(rejected.errorMessage).toBe(t("api.tts.localUnavailableOnMobile"));

    const disabledMobile = validBaseDraft({
      gpt_sovits_api_path: "",
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_provider: "none",
    });
    expect(validate(disabledMobile, true).payload?.api.tts_provider).toBe("none");

    const cloudMobile = validBaseDraft({
      gpt_sovits_api_path: "",
      llm_api_key: { Deepseek: "sk-deepseek", 硅基流动: "sk-sf-shared" },
      tts_extra_configs: { "siliconflow-tts": { api_key: "", reuse_llm_key: true } },
      tts_provider: "siliconflow-tts",
    });
    expect(validate(cloudMobile, true).payload?.api.tts_provider).toBe("siliconflow-tts");

    const cosyvoiceMobile = validBaseDraft({
      gpt_sovits_api_path: "",
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_extra_configs: {},
      tts_provider: "cosyvoice",
    });
    expect(validate(cosyvoiceMobile, true).payload?.api.tts_provider).toBe("cosyvoice");

    const kaggleMobileValid = validBaseDraft({
      gpt_sovits_api_path: "",
      gpt_sovits_url: "https://kaggle.example",
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_provider: "kaggle-gpt-sovits",
    });
    expect(validate(kaggleMobileValid, true).payload?.api.tts_provider).toBe("kaggle-gpt-sovits");

    const kaggleMobileMissingUrl = validBaseDraft({
      gpt_sovits_api_path: "",
      gpt_sovits_url: "",
      llm_api_key: { Deepseek: "sk-deepseek" },
      tts_provider: "kaggle-gpt-sovits",
    });
    expect(validate(kaggleMobileMissingUrl, true).errorMessage).toBe(t("ops.api.tts.urlRequired"));
  });
});
