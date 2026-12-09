import { afterEach, describe, expect, it } from "vitest";

import { apiSchemaWithAdapterOptions } from "../../../features/api-settings/apiSettingsUtils";
import {
  ASR_PROVIDER_SPECS,
  LLM_PROVIDER_SPECS,
  T2I_PROVIDER_SPECS,
  TTS_PROVIDER_SPECS,
  VISION_NON_REMOTE_PROVIDERS,
  VISION_PROVIDER_SPECS,
} from "../../../shared/config/providerSpecs";
import { translateMessage } from "../../../shared/i18n";
import { frontendMessages } from "../../../shared/i18n/messages";
import { getActiveFrontendLanguage, setActiveFrontendLanguage } from "../../../shared/i18n/runtimeLanguage";
import { buildSampleAdapterCatalog } from "../../../shared/platform/sampleAdapterCatalog";
import { sampleConfig } from "../../../shared/platform/sampleData";

const INITIAL_LANGUAGE = getActiveFrontendLanguage();

describe("sampleAdapterCatalog", () => {
  afterEach(() => {
    setActiveFrontendLanguage(INITIAL_LANGUAGE);
  });
  it("stays synchronized with providerSpecs for all domains", () => {
    const catalog = buildSampleAdapterCatalog();

    expect(sampleConfig.adapter_catalog).toEqual(catalog);
    expect(catalog.llm.map((item) => item.value)).toEqual(LLM_PROVIDER_SPECS.map((spec) => spec.id));
    expect(catalog.asr.map((item) => item.value)).toEqual(ASR_PROVIDER_SPECS.map((spec) => spec.id));
    expect(catalog.t2i.map((item) => item.value)).toEqual(T2I_PROVIDER_SPECS.map((spec) => spec.id));
    expect(catalog.tts.map((item) => item.value)).toEqual([
      "none",
      ...TTS_PROVIDER_SPECS.filter((spec) => spec.inSelectOptions).map((spec) => spec.id),
    ]);

    const expectedVisionIds = [
      ...(VISION_NON_REMOTE_PROVIDERS.includes("auto") ? ["auto"] : []),
      ...VISION_PROVIDER_SPECS.map((spec) => spec.id),
      ...VISION_NON_REMOTE_PROVIDERS.filter((id) => id !== "auto"),
    ];
    expect((catalog.vision ?? []).map((item) => item.value)).toEqual(expectedVisionIds);
  });

  it("derives cloud T2I and TTS default base URLs and models from providerSpecs", () => {
    const catalog = buildSampleAdapterCatalog();

    for (const spec of T2I_PROVIDER_SPECS) {
      if (!spec.isCloud) continue;
      const option = catalog.t2i.find((item) => item.value === spec.id);
      expect(option).toBeDefined();
      if (spec.defaultBaseUrl && option?.schema?.base_url) {
        expect(option.schema.base_url.default).toBe(spec.defaultBaseUrl);
      }
      if (spec.defaultModel && option?.schema?.model) {
        expect(option.schema.model.default).toBe(spec.defaultModel);
      }
    }

    for (const spec of TTS_PROVIDER_SPECS) {
      if (!spec.inSelectOptions) continue;
      const option = catalog.tts.find((item) => item.value === spec.id);
      expect(option).toBeDefined();
      if (spec.defaultCloudBaseUrl && option?.schema?.base_url) {
        expect(option.schema.base_url.default).toBe(spec.defaultCloudBaseUrl);
      }
      if (spec.defaultModel && option?.schema?.model) {
        expect(option.schema.model.default).toBe(spec.defaultModel);
      }
    }
  });

  it("localizes disabled-TTS option in buildSampleAdapterCatalog and apiSchemaWithAdapterOptions across locales", () => {
    for (const lang of ["zh_CN", "en", "ja"] as const) {
      setActiveFrontendLanguage(lang);
      const catalog = buildSampleAdapterCatalog();
      expect(catalog.tts[0]).toMatchObject({
        label: frontendMessages[lang]["ops.api.tts.noneOption"],
        value: "none",
      });

      const groups = apiSchemaWithAdapterOptions(sampleConfig.adapter_catalog, sampleConfig.api_config, (key, values) =>
        translateMessage(lang, key, values),
      );
      const ttsField = groups.flatMap((group) => group.fields).find((field) => field.name === "tts_provider");
      expect(ttsField).toBeDefined();
      const noneOption = ttsField?.options?.find((option) => option.value === "none");
      expect(noneOption?.label).toBe(frontendMessages[lang]["ops.api.tts.noneOption"]);
    }
  });
});
