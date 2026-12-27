import { useId, useState } from "react";
import { ChevronDown, ExternalLink, PlugZap } from "lucide-react";

import { getOrderedLlmQuickPresetGroups, matchesLlmQuickPreset } from "../../../entities/config/llmQuickPresets";
import { openExternal } from "../../../entities/files/repository";
import { useI18n } from "../../../shared/i18n";
import { AsyncButton, Button } from "../../../shared/ui";
import {
  LlmApiKeyField,
  LlmBaseUrlField,
  LlmConnectionStatus,
  LlmModelField,
  LlmProviderField,
  type LlmConnectionProps,
} from "./LlmConnectionFields";
import "./LlmServicePicker.css";

/**
 * The connection on a wide screen: pick a service, fetch its key, paste it.
 * The address and model come with the service, so they stay folded until someone wants to change them.
 * A key belongs to its service: without one, it would be filed under, and sent to, whichever was there before.
 */
export function LlmServicePicker(props: LlmConnectionProps) {
  const { language, t } = useI18n();
  const groupName = useId();
  const {
    apiKey,
    baseUrl,
    canSave,
    model,
    modelFieldHelp,
    onApplyQuickPreset,
    onBaseUrlChange,
    onModelChange,
    onProviderChange,
    onTestConnection,
    provider,
    requiresApiKey,
    testing,
  } = props;
  /** Someone's own service, first without a provider and then with one. */
  const [own, setOwn] = useState<"unnamed" | "named" | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const presets = getOrderedLlmQuickPresetGroups(language).flatMap((group) => group.presets);
  const matched = presets.find((preset) => matchesLlmQuickPreset(preset, { baseUrl, model, provider }));
  const current = own ? undefined : matched;
  const usesOwnService = Boolean(own) || (!matched && Boolean(apiKey.trim() || model.trim()));
  const picked = own !== "unnamed" && (Boolean(current) || usesOwnService);

  return (
    <section className="onboarding-section-card llm-service-picker">
      <div className="llm-service-picker__part">
        <div className="llm-service-picker__heading">
          <h3>{t("onboarding.quick.api.pick")}</h3>
          <LlmConnectionStatus {...props} />
        </div>
        <div aria-label={t("onboarding.quick.api.pick")} className="llm-service-picker__services" role="radiogroup">
          {presets.map((preset, index) => (
            <label className="llm-service-picker__service" key={preset.id} title={t(preset.descKey)}>
              <input
                checked={current?.id === preset.id}
                className="visually-hidden"
                disabled={testing}
                name={groupName}
                onChange={() => {
                  setOwn(null);
                  onApplyQuickPreset(preset);
                }}
                type="radio"
                value={preset.id}
              />
              <span className="llm-service-picker__name">
                <span>{t(preset.titleKey)}</span>
                {index === 0 ? <em>{t("onboarding.quick.api.recommended")}</em> : null}
              </span>
              <span className="llm-service-picker__about">{t(preset.descKey)}</span>
            </label>
          ))}
          <label className="llm-service-picker__service">
            <input
              checked={usesOwnService}
              className="visually-hidden"
              disabled={testing}
              name={groupName}
              onChange={() => {
                setOwn("unnamed");
                setDetailsOpen(true);
              }}
              type="radio"
              value="own"
            />
            <span className="llm-service-picker__name">
              <span>{t("onboarding.quick.api.own")}</span>
            </span>
            <span className="llm-service-picker__about">{t("onboarding.quick.api.ownBody")}</span>
          </label>
        </div>
      </div>

      <div className="llm-service-picker__part">
        <div className="llm-service-picker__heading">
          <h3>{t("onboarding.quick.api.key")}</h3>
          {current?.docsUrl ? (
            <Button
              icon={<ExternalLink aria-hidden className="button__icon" />}
              onClick={() => openExternal(current.docsUrl!)}
            >
              {t("onboarding.quick.api.getKey", { service: t(current.titleKey) })}
            </Button>
          ) : null}
        </div>
        <div className={usesOwnService ? "onboarding-form-grid" : undefined}>
          {usesOwnService ? (
            <LlmProviderField
              {...props}
              onProviderChange={(next) => {
                setOwn("named");
                onProviderChange(next);
              }}
              prompt={own === "unnamed" ? t("onboarding.quick.api.provider") : undefined}
            />
          ) : null}
          <LlmApiKeyField {...props} apiKey={picked ? apiKey : ""} testing={testing || !picked} />
        </div>
        {picked && modelFieldHelp?.tone === "error" && !detailsOpen ? (
          <p className="onboarding-field__error-help">{modelFieldHelp.text}</p>
        ) : null}
      </div>

      {picked ? (
        <details
          className="llm-service-picker__details"
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
          open={detailsOpen}
        >
          <summary>
            <span>{t("onboarding.quick.api.details")}</span>
            {model.trim() ? <span className="llm-service-picker__model">{model}</span> : null}
            <ChevronDown aria-hidden size={16} />
          </summary>
          <div className="onboarding-form-grid">
            <LlmBaseUrlField
              {...props}
              onBaseUrlChange={(value) => {
                setOwn("named");
                onBaseUrlChange(value);
              }}
            />
            <LlmModelField
              {...props}
              onModelChange={(value) => {
                setOwn("named");
                onModelChange(value);
              }}
            />
          </div>
        </details>
      ) : null}

      <div className="onboarding-section-card__footer">
        <p className="onboarding-field-hint">
          {picked && canSave
            ? null
            : t(
                !picked
                  ? own
                    ? "onboarding.quick.api.providerFirst"
                    : "onboarding.quick.api.pickFirst"
                  : requiresApiKey
                    ? "onboarding.quick.api.keyNeeded"
                    : "onboarding.api.missingFieldsHintNoKey",
              )}
        </p>
        <AsyncButton
          disabled={!picked || !canSave || testing}
          icon={<PlugZap aria-hidden size={16} />}
          loading={testing}
          onClick={onTestConnection}
        >
          {t("onboarding.actions.testConnection")}
        </AsyncButton>
      </div>
    </section>
  );
}
