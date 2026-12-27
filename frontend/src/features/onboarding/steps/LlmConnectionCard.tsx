import { PlugZap } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { AsyncButton } from "../../../shared/ui";
import { LlmQuickPresets } from "../../api-settings/LlmQuickPresets";
import {
  LlmApiKeyField,
  LlmBaseUrlField,
  LlmConnectionStatus,
  LlmModelField,
  LlmProviderField,
  type LlmConnectionProps,
} from "./LlmConnectionFields";

/** The connection on the phone: every field in one card. The wide screen has `LlmServicePicker`. */
export function LlmConnectionCard(props: LlmConnectionProps) {
  const { t } = useI18n();
  const { baseUrl, canSave, model, onApplyQuickPreset, onTestConnection, provider, requiresApiKey, testing } = props;

  return (
    <section className="onboarding-section-card">
      <div className="onboarding-section-card__header">
        <div>
          <div className="llm-quick-presets-title-row">
            <h3>{t("onboarding.api.llmSectionTitle")}</h3>
            <LlmQuickPresets
              activeBaseUrl={baseUrl}
              activeModel={model}
              activeProvider={provider}
              disabled={testing}
              onApplyPreset={onApplyQuickPreset}
            />
          </div>
          <p>{t("onboarding.mobile.api.sectionBody")}</p>
        </div>
        <LlmConnectionStatus {...props} />
      </div>

      <div className="onboarding-form-grid">
        <LlmProviderField {...props} />
        <LlmBaseUrlField {...props} />
        <LlmApiKeyField {...props} />
        <LlmModelField {...props} />
      </div>

      <div className="onboarding-section-card__footer">
        {!canSave ? (
          <p className="onboarding-field-hint">
            {t(requiresApiKey ? "onboarding.api.missingFieldsHint" : "onboarding.api.missingFieldsHintNoKey")}
          </p>
        ) : (
          <span />
        )}
        <div className="onboarding-panel-inline-actions">
          <AsyncButton
            disabled={!canSave || testing}
            icon={<PlugZap aria-hidden size={16} />}
            loading={testing}
            onClick={onTestConnection}
            variant="primary"
          >
            {t("onboarding.actions.testConnection")}
          </AsyncButton>
        </div>
      </div>
    </section>
  );
}
