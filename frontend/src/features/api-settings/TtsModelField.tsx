import { useState } from "react";
import { RefreshCw } from "lucide-react";

import { fetchTtsModels } from "../../entities/config/repository";
import type { AdapterExtraFieldSchema } from "../../entities/config/types";
import { getTtsProviderSpec } from "../../shared/config/providerSpecs";
import { isMessageKey, useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import type { LlmModelOption } from "../../shared/platform/types";
import { AsyncButton, FieldHelpTooltip, useOptionalToast } from "../../shared/ui";
import { mergeModelOptions } from "./apiSettingsUtils";
import { EditableModelSelect } from "./EditableModelSelect";

interface TtsModelFieldProps {
  disabled: boolean;
  /** The form's current values: the API key, voice and endpoint the models are checked with. */
  extraValues: Record<string, unknown>;
  onChange: (value: string) => void;
  provider: string;
  schema: AdapterExtraFieldSchema;
  value: string;
}

/** Whether the voice settings draw `provider`'s model field as a list of its known models. */
export function hasTtsModelList(provider: string): boolean {
  return Boolean(getTtsProviderSpec(provider)?.knownModels.length);
}

function checkKey(provider: string, values: Record<string, unknown>): string {
  return [provider, values.api_key, values.voice, values.base_url].map((part) => String(part ?? "")).join("\n");
}

/**
 * The voice model field: the provider's known models to pick from (any other can be typed), and,
 * where the provider allows it, a button that keeps only the ones this API key and voice can use.
 */
export function TtsModelField({ disabled, extraValues, onChange, provider, schema, value }: TtsModelFieldProps) {
  const { t } = useI18n();
  const { showToast } = useOptionalToast();
  const spec = getTtsProviderSpec(provider);
  const [checked, setChecked] = useState<{ key: string; options: LlmModelOption[] } | null>(null);
  const [pending, setPending] = useState(false);
  const key = checkKey(provider, extraValues);
  const known = (spec?.knownModels ?? []).map((id) => ({ id, tags: [] }));
  const listed = checked && checked.key === key ? checked.options : known;
  const options = mergeModelOptions(listed, value ? [{ id: value, tags: [] }] : []);
  const label = schema.labelKey && isMessageKey(schema.labelKey) ? t(schema.labelKey) : schema.label || "model";
  const description =
    schema.descriptionKey && isMessageKey(schema.descriptionKey) ? t(schema.descriptionKey) : schema.description;
  const fieldId = `tts-model-${provider}`;

  const checkModels = async () => {
    setPending(true);
    try {
      const usable = await fetchTtsModels({ config: extraValues, provider });
      setChecked({ key, options: usable });
      const title = t("api.tts.cloud.fetchModelsTitle");
      if (!usable.length) {
        showToast({ kind: "error", message: t("api.tts.cloud.fetchModelsEmpty", { count: known.length }), title });
        return;
      }
      if (!value.trim()) {
        onChange(usable[0].id);
      }
      showToast({
        kind: "success",
        message: t("api.tts.cloud.fetchModelsDone", {
          count: usable.length,
          models: usable.map((option) => option.id).join(", "),
        }),
        title,
      });
    } catch (error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t) || t("api.tts.cloud.fetchModelsFailed"),
        title: t("api.tts.cloud.fetchModelsTitle"),
      });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="field-row tts-model-field">
      <span className="field-row__label">
        <label className="field-row__label-text" htmlFor={fieldId}>
          {label}
        </label>
        {description ? <FieldHelpTooltip id={`${fieldId}-help`} text={description} /> : null}
      </span>
      <span className="field-row__control">
        <span className="api-page__model-control">
          <EditableModelSelect
            disabled={disabled}
            id={fieldId}
            onChange={onChange}
            options={options}
            placeholder={spec?.defaultModel ?? ""}
            value={value}
          />
          {spec?.modelProbe ? (
            <AsyncButton
              disabled={disabled}
              icon={<RefreshCw aria-hidden className="button__icon" />}
              loading={pending}
              onClick={() => void checkModels()}
            >
              {pending ? t("api.tts.cloud.fetchingModels") : t("api.tts.cloud.fetchModels")}
            </AsyncButton>
          ) : null}
        </span>
      </span>
    </div>
  );
}
