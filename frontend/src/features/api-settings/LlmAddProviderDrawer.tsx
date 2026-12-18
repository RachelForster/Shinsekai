import { useState } from "react";
import { Plus, X } from "lucide-react";

import { getLlmProviderSpec, llmProviderRequiresApiKeyFromSpec } from "../../shared/config/providerSpecs";
import { useI18n } from "../../shared/i18n";
import { Button, IconButton, Select, TextInput } from "../../shared/ui";
import { llmDefaultBaseUrls } from "./apiSettingsUtils";

export interface AddProviderPayload {
  apiKey: string;
  baseUrl: string;
  model: string;
  provider: string;
}

interface LlmAddProviderDrawerProps {
  configuredProviders: ReadonlySet<string>;
  disabled: boolean;
  existingApiKeys: Record<string, string>;
  existingBaseUrls: Record<string, string>;
  existingModels: Record<string, string>;
  onAdd: (payload: AddProviderPayload) => void;
  onCancel: () => void;
  providerOptions: Array<{ label: string; value: string }>;
}

export function LlmAddProviderDrawer({
  configuredProviders,
  disabled,
  existingApiKeys,
  existingBaseUrls,
  existingModels,
  onAdd,
  onCancel,
  providerOptions,
}: LlmAddProviderDrawerProps) {
  const { t } = useI18n();
  const initialProvider =
    providerOptions.find((option) => !configuredProviders.has(option.value))?.value ??
    providerOptions[0]?.value ??
    "ChatGPT";
  const initialSpec = getLlmProviderSpec(initialProvider);
  const [provider, setProvider] = useState(initialProvider);
  const [apiKey, setApiKey] = useState(existingApiKeys[initialProvider] ?? "");
  const [baseUrl, setBaseUrl] = useState(
    existingBaseUrls[initialProvider] ?? llmDefaultBaseUrls[initialProvider] ?? "",
  );
  const [model, setModel] = useState(
    existingModels[initialProvider] ?? initialSpec?.defaultModels[0] ?? initialSpec?.placeholderModel ?? "",
  );
  const [error, setError] = useState("");

  const requiresKey = llmProviderRequiresApiKeyFromSpec(provider);
  const spec = getLlmProviderSpec(provider);
  const defaultModelHint = spec?.defaultModels[0] ?? spec?.placeholderModel ?? "";

  const handleProviderChange = (nextProvider: string) => {
    const nextSpec = getLlmProviderSpec(nextProvider);
    setProvider(nextProvider);
    setApiKey(existingApiKeys[nextProvider] ?? "");
    setBaseUrl(existingBaseUrls[nextProvider] ?? llmDefaultBaseUrls[nextProvider] ?? "");
    setModel(existingModels[nextProvider] ?? nextSpec?.defaultModels[0] ?? nextSpec?.placeholderModel ?? "");
    setError("");
  };

  const handleConfirm = () => {
    const cleanProvider = provider.trim();
    const cleanKey = apiKey.trim();
    const cleanUrl = baseUrl.trim();
    const cleanModel = model.trim();
    if (!cleanProvider) {
      return;
    }
    if (llmProviderRequiresApiKeyFromSpec(cleanProvider) && !cleanKey) {
      setError(t("api.schema.llmRouting.addProviderKeyRequired"));
      return;
    }
    onAdd({
      apiKey: cleanKey,
      baseUrl: cleanUrl || llmDefaultBaseUrls[cleanProvider] || "",
      model: cleanModel,
      provider: cleanProvider,
    });
  };

  return (
    <div className="llm-routing-add-drawer" data-testid="llm-add-provider-drawer">
      <div className="llm-routing-add-drawer__header">
        <span className="llm-routing-add-drawer__title">{t("api.schema.llmRouting.addProviderTitle")}</span>
        <IconButton disabled={disabled} label={t("common.close")} onClick={onCancel}>
          <X aria-hidden className="icon-button__icon" />
        </IconButton>
      </div>
      <div className="llm-routing-add-drawer__grid">
        <label className="llm-routing-add-drawer__field">
          <span className="llm-routing-add-drawer__label">{t("api.schema.llmRouting.provider")}</span>
          <Select disabled={disabled} onChange={(event) => handleProviderChange(event.target.value)} value={provider}>
            {providerOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        {requiresKey ? (
          <label className="llm-routing-add-drawer__field">
            <span className="llm-routing-add-drawer__label">{t("api.schema.llmRouting.apiKey")}</span>
            <TextInput
              disabled={disabled}
              onChange={(event) => {
                setApiKey(event.target.value);
                setError("");
              }}
              placeholder={t("api.schema.llmRouting.apiKeyPlaceholder")}
              type="password"
              value={apiKey}
            />
          </label>
        ) : null}
        <label className="llm-routing-add-drawer__field">
          <span className="llm-routing-add-drawer__label">{t("api.schema.llmRouting.baseUrl")}</span>
          <TextInput
            disabled={disabled}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder={llmDefaultBaseUrls[provider] || t("api.schema.llmRouting.baseUrlPlaceholder")}
            type="url"
            value={baseUrl}
          />
        </label>
        <label className="llm-routing-add-drawer__field">
          <span className="llm-routing-add-drawer__label">{t("api.schema.llmRouting.model")}</span>
          <TextInput
            disabled={disabled}
            onChange={(event) => setModel(event.target.value)}
            placeholder={defaultModelHint || t("api.schema.llmRouting.modelPlaceholder")}
            value={model}
          />
        </label>
      </div>
      {error ? (
        <p className="llm-routing-add-drawer__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="llm-routing-add-drawer__actions">
        <Button disabled={disabled} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button
          disabled={disabled}
          icon={<Plus aria-hidden className="button__icon" />}
          onClick={handleConfirm}
          variant="primary"
        >
          {t("api.schema.llmRouting.addProviderConfirm")}
        </Button>
      </div>
    </div>
  );
}
