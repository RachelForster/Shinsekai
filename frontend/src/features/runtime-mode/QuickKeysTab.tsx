import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlugZap } from "lucide-react";

import { configQueryKey, getAppConfig, saveApiConfig, testLlmConnection } from "../../entities/config/repository";
import { llmDefaultBaseUrls, llmProviderOptions } from "../../entities/config/schema";
import { LLM_PROVIDER_SILICONFLOW } from "../../shared/constants";
import { resolveFormOptionLabel } from "../../shared/form-schema";
import { useOptionalI18n } from "../../shared/i18n";
import type { RuntimeTarget } from "../../shared/platform/runtimeTarget";
import { getLlmProviderPreset } from "../../shared/platform/standalone/ai/adapters/llm/presets";
import {
  buildStandaloneAdapterCatalog,
  listRegisteredTtsAdapters,
} from "../../shared/platform/standalone/ai/adapters/registry";
import { Button, Select, TextInput, useToast } from "../../shared/ui";

interface QuickKeysTabProps {
  open: boolean;
  target: RuntimeTarget;
}

export function QuickKeysTab({ open, target }: QuickKeysTabProps) {
  const { t } = useOptionalI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const configQuery = useQuery({
    queryFn: getAppConfig,
    queryKey: configQueryKey,
    enabled: open,
  });

  const [llmProvider, setLlmProvider] = useState(LLM_PROVIDER_SILICONFLOW);
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmBaseUrl, setLlmBaseUrl] = useState("https://api.siliconflow.cn/v1");
  const [llmModel, setLlmModel] = useState("deepseek-ai/DeepSeek-V3");
  const [ttsProvider, setTtsProvider] = useState("openai-speech");
  const [ttsReuseLlmKey, setTtsReuseLlmKey] = useState(true);
  const [ttsApiKey, setTtsApiKey] = useState("");
  const [ttsBaseUrl, setTtsBaseUrl] = useState("https://api.siliconflow.cn/v1");
  const [ttsVoiceId, setTtsVoiceId] = useState("FunAudioLLM/CosyVoice2-0.5B:claire");
  const [ttsGroupId, setTtsGroupId] = useState("");
  const [savingKeys, setSavingKeys] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);

  const loadTtsFieldsFromConfig = (
    providerId: string,
    extraConfigs: Record<string, Record<string, unknown>> | undefined,
  ) => {
    const adapter = listRegisteredTtsAdapters().find((item) => item.id === providerId);
    const extra = extraConfigs?.[providerId] ?? {};
    setTtsReuseLlmKey(extra.reuse_llm_key !== false);
    setTtsApiKey(typeof extra.api_key === "string" ? extra.api_key : "");
    setTtsBaseUrl(
      typeof extra.base_api_url === "string" && extra.base_api_url
        ? extra.base_api_url
        : String(adapter?.schema.base_api_url?.default ?? ""),
    );
    setTtsVoiceId(
      typeof extra.default_voice_id === "string" && extra.default_voice_id
        ? extra.default_voice_id
        : String(adapter?.schema.default_voice_id?.default ?? ""),
    );
    setTtsGroupId(typeof extra.group_id === "string" ? extra.group_id : "");
  };

  useEffect(() => {
    if (!open || !configQuery.data) return;
    const api = configQuery.data.api_config;
    const provider = api.llm_provider || LLM_PROVIDER_SILICONFLOW;
    const preset = getLlmProviderPreset(provider);
    setLlmProvider(provider);
    setLlmApiKey(api.llm_api_key?.[provider] ?? "");
    setLlmBaseUrl(
      api.llm_base_urls?.[provider] || api.llm_base_url || llmDefaultBaseUrls[provider] || preset.defaultBaseUrl,
    );
    setLlmModel(api.llm_model?.[provider] || preset.defaultModel);

    const activeTts = api.tts_provider || "openai-speech";
    setTtsProvider(activeTts);
    loadTtsFieldsFromConfig(activeTts, api.tts_extra_configs);
  }, [open, configQuery.data]);

  const handleLlmProviderSwitch = (nextProvider: string) => {
    const api = configQuery.data?.api_config;
    const preset = getLlmProviderPreset(nextProvider);
    setLlmProvider(nextProvider);
    setLlmApiKey(api?.llm_api_key?.[nextProvider] ?? "");
    setLlmBaseUrl(api?.llm_base_urls?.[nextProvider] || llmDefaultBaseUrls[nextProvider] || preset.defaultBaseUrl);
    setLlmModel(api?.llm_model?.[nextProvider] || preset.defaultModel);
  };

  const handleTtsProviderSwitch = (nextTts: string) => {
    setTtsProvider(nextTts);
    loadTtsFieldsFromConfig(nextTts, configQuery.data?.api_config.tts_extra_configs);
  };

  const handleSaveKeys = async () => {
    const currentConfig = configQuery.data;
    if (!currentConfig) return;
    setSavingKeys(true);
    try {
      const currentApi = currentConfig.api_config;
      const nextApi = {
        ...currentApi,
        llm_provider: llmProvider,
        llm_base_url: llmBaseUrl.trim(),
        llm_api_key: {
          ...currentApi.llm_api_key,
          [llmProvider]: llmApiKey.trim(),
        },
        llm_base_urls: {
          ...currentApi.llm_base_urls,
          [llmProvider]: llmBaseUrl.trim(),
        },
        llm_model: {
          ...currentApi.llm_model,
          [llmProvider]: llmModel.trim(),
        },
        tts_provider: ttsProvider,
        tts_extra_configs: {
          ...currentApi.tts_extra_configs,
          ...(ttsProvider !== "none"
            ? {
                [ttsProvider]: {
                  ...(currentApi.tts_extra_configs?.[ttsProvider] ?? {}),
                  reuse_llm_key: ttsReuseLlmKey,
                  api_key: ttsApiKey.trim(),
                  base_api_url: ttsBaseUrl.trim(),
                  default_voice_id: ttsVoiceId.trim(),
                  ...(ttsProvider === "minimax-tts" ? { group_id: ttsGroupId.trim() } : {}),
                },
              }
            : {}),
        },
      };

      await saveApiConfig(nextApi);
      await queryClient.invalidateQueries({ queryKey: configQueryKey });
      showToast({
        kind: "success",
        title: t("ops.runtime.keysSavedTitle"),
        message: t("ops.runtime.keysSavedMsg"),
      });
    } catch (error) {
      showToast({
        kind: "error",
        title: t("ops.runtime.saveFailed"),
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSavingKeys(false);
    }
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    try {
      const result = await testLlmConnection({
        provider: llmProvider,
        apiKey: llmApiKey.trim(),
        baseUrl: llmBaseUrl.trim(),
        model: llmModel.trim(),
      });
      showToast({
        kind: "success",
        title: t("ops.runtime.testPassed"),
        message: result.message,
      });
    } catch (error) {
      showToast({
        kind: "error",
        title: t("ops.runtime.testFailed"),
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTestingLlm(false);
    }
  };

  const catalogTtsOptions = configQuery.data?.adapter_catalog?.tts ?? buildStandaloneAdapterCatalog(target).tts;
  const selectedTtsAdapter = listRegisteredTtsAdapters().find((a) => a.id === ttsProvider);
  const selectedTtsNeedsCorsProxy =
    (target === "toy" || target === "web") && selectedTtsAdapter?.browserCors === "proxy-only";

  return (
    <div className="runtime-mode-dialog__section">
      <p className="runtime-mode-dialog__hint">{t("ops.runtime.keysHint")}</p>

      <div className="runtime-mode-dialog__grid">
        <label className="runtime-mode-dialog__field">
          <span>{t("ops.runtime.llmProviderLabel")}</span>
          <Select onChange={(e) => handleLlmProviderSwitch(e.target.value)} value={llmProvider}>
            {llmProviderOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {resolveFormOptionLabel(opt, t)}
              </option>
            ))}
          </Select>
        </label>

        <label className="runtime-mode-dialog__field">
          <span>{t("ops.runtime.modelIdLabel")}</span>
          <TextInput
            onChange={(e) => setLlmModel(e.target.value)}
            placeholder="deepseek-ai/DeepSeek-V3"
            value={llmModel}
          />
        </label>

        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
          <span>LLM API Key</span>
          <TextInput
            autoComplete="off"
            onChange={(e) => setLlmApiKey(e.target.value)}
            placeholder="sk-..."
            type="password"
            value={llmApiKey}
          />
        </label>

        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
          <span>{t("ops.runtime.baseUrlLabel")}</span>
          <TextInput
            onChange={(e) => setLlmBaseUrl(e.target.value)}
            placeholder="https://api.siliconflow.cn/v1"
            value={llmBaseUrl}
          />
        </label>
      </div>

      <hr className="runtime-mode-dialog__divider" />

      <div className="runtime-mode-dialog__grid">
        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
          <span>{t("ops.runtime.ttsProviderLabel")}</span>
          <Select onChange={(e) => handleTtsProviderSwitch(e.target.value)} value={ttsProvider}>
            {catalogTtsOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </label>

        {selectedTtsNeedsCorsProxy ? (
          <p className="runtime-mode-dialog__warn">{t("ops.runtime.corsWarn", { provider: ttsProvider })}</p>
        ) : null}

        {ttsProvider !== "none" && ttsProvider !== "browser-speech" ? (
          <>
            {ttsProvider === "openai-speech" ? (
              <label className="runtime-mode-dialog__checkbox runtime-mode-dialog__field--full">
                <input checked={ttsReuseLlmKey} onChange={(e) => setTtsReuseLlmKey(e.target.checked)} type="checkbox" />
                <span>{t("ops.runtime.reuseLlmKey")}</span>
              </label>
            ) : null}

            {!(ttsProvider === "openai-speech" && ttsReuseLlmKey) ? (
              <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
                <span>{t("ops.runtime.ttsApiKeyLabel")}</span>
                <TextInput
                  autoComplete="off"
                  onChange={(e) => setTtsApiKey(e.target.value)}
                  placeholder={t("ops.runtime.ttsApiKeyPlaceholder")}
                  type="password"
                  value={ttsApiKey}
                />
              </label>
            ) : null}

            <label className="runtime-mode-dialog__field">
              <span>{t("ops.runtime.ttsVoiceIdLabel")}</span>
              <TextInput
                onChange={(e) => setTtsVoiceId(e.target.value)}
                placeholder="FunAudioLLM/CosyVoice2-0.5B:claire"
                value={ttsVoiceId}
              />
            </label>

            <label className="runtime-mode-dialog__field">
              <span>{t("ops.runtime.ttsBaseUrlLabel")}</span>
              <TextInput
                onChange={(e) => setTtsBaseUrl(e.target.value)}
                placeholder="https://api.siliconflow.cn/v1"
                value={ttsBaseUrl}
              />
            </label>

            {ttsProvider === "minimax-tts" ? (
              <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
                <span>MiniMax Group ID</span>
                <TextInput
                  onChange={(e) => setTtsGroupId(e.target.value)}
                  placeholder={t("ops.runtime.groupIdPlaceholder")}
                  value={ttsGroupId}
                />
              </label>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="runtime-mode-dialog__actions">
        <Button
          disabled={testingLlm}
          icon={<PlugZap aria-hidden className="button__icon" />}
          onClick={() => void handleTestLlm()}
          type="button"
        >
          {testingLlm ? t("ops.runtime.testing") : t("ops.runtime.testLlm")}
        </Button>
        <Button
          disabled={savingKeys || !configQuery.data}
          onClick={() => void handleSaveKeys()}
          type="button"
          variant="primary"
        >
          {savingKeys ? t("ops.runtime.saving") : t("ops.runtime.saveConfig")}
        </Button>
      </div>
    </div>
  );
}
