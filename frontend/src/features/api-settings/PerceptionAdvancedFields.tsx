import { Copy, RefreshCw, SlidersHorizontal } from "lucide-react";

import type { ApiConfig } from "../../entities/config/types";
import {
  PERCEPTION_BOUNDS,
  PERCEPTION_DEFAULTS,
  PERCEPTION_PROBE_FALLBACK_API_KEY,
} from "../../shared/config/perceptionDefaults";
import { useI18n } from "../../shared/i18n";
import { DEFAULT_PERCEPTION_MODEL, effectivePerceptionModel } from "../../shared/platform/perceptionModel";
import type { PerceptionLocalServerStatus } from "../../shared/platform/types";
import { AsyncButton, Button, FieldHelpTooltip, NumberInput, Switch, TextInput } from "../../shared/ui";
import { clampFloat, clampInt, mergeModelOptions } from "./apiSettingsUtils";
import { EditableModelSelect } from "./EditableModelSelect";

interface PerceptionAdvancedFieldsProps {
  disabled: boolean;
  draft: ApiConfig;
  /** Asks the vision server for its models (they arrive as `modelOptions`). */
  fetchModelsPending: boolean;
  localServer: PerceptionLocalServerStatus | null;
  localServerSupported: boolean;
  modelOptions: readonly string[];
  onCopyIngestUrl: () => void;
  onFetchModels: () => void;
  onPatch: (changes: Partial<ApiConfig>) => void;
  onResetProbe: () => void;
  recentServerLog?: string;
  resolvedIngestUrl: string;
}

export function PerceptionAdvancedFields({
  disabled,
  draft,
  fetchModelsPending,
  localServer,
  localServerSupported,
  modelOptions,
  onCopyIngestUrl,
  onFetchModels,
  onPatch,
  onResetProbe,
  recentServerLog,
  resolvedIngestUrl,
}: PerceptionAdvancedFieldsProps) {
  const { t } = useI18n();
  const useGgufModel = localServerSupported && draft.perception_use_gguf;

  return (
    <details className="perception-settings__advanced">
      <summary className="perception-settings__advanced-summary">
        <SlidersHorizontal aria-hidden className="t2i-setup__advanced-icon" />
        <span>{t("api.perception.advancedTitle")}</span>
      </summary>

      <div className="perception-settings__advanced-body">
        <h3 className="perception-settings__group-title">{t("api.perception.modelConnection")}</h3>
        <div className="form-grid perception-settings__fields">
          <label className="field-row">
            <span className="field-row__label">{t("api.perception.model")}</span>
            <span className="field-row__control">
              {useGgufModel ? (
                <TextInput disabled placeholder={DEFAULT_PERCEPTION_MODEL} value={effectivePerceptionModel(draft)} />
              ) : (
                <span className="api-page__model-control">
                  <EditableModelSelect
                    disabled={disabled}
                    id="perception-model"
                    onChange={(next) => {
                      onResetProbe();
                      onPatch({ perception_model: next });
                    }}
                    options={mergeModelOptions(
                      modelOptions.map((model) => ({ id: model, tags: ["vision"] })),
                      draft.perception_model ? [{ id: draft.perception_model, tags: [] }] : [],
                    )}
                    placeholder={DEFAULT_PERCEPTION_MODEL}
                    value={draft.perception_model}
                  />
                  <AsyncButton
                    disabled={disabled}
                    icon={<RefreshCw aria-hidden className="button__icon" />}
                    loading={fetchModelsPending}
                    onClick={onFetchModels}
                  >
                    {t("api.perception.fetchModels")}
                  </AsyncButton>
                </span>
              )}
            </span>
          </label>

          <label className="field-row">
            <span className="field-row__label">{t("api.perception.baseUrl")}</span>
            <span className="field-row__control">
              <TextInput
                disabled={disabled}
                onChange={(event) => {
                  onResetProbe();
                  onPatch({ perception_base_url: event.currentTarget.value });
                }}
                placeholder={PERCEPTION_DEFAULTS.baseUrl}
                type="url"
                value={draft.perception_base_url}
              />
            </span>
          </label>

          {localServerSupported ? (
            <label className="field-row">
              <span className="field-row__label">{t("api.perception.pythonPath")}</span>
              <span className="field-row__control">
                <TextInput
                  disabled={disabled}
                  onChange={(event) => onPatch({ perception_python_path: event.currentTarget.value })}
                  placeholder={localServer?.detectedPythonPath || t("api.perception.pythonPathPlaceholder")}
                  value={draft.perception_python_path}
                />
              </span>
            </label>
          ) : null}

          <label className="field-row">
            <span className="field-row__label">{t("api.perception.apiKey")}</span>
            <span className="field-row__control">
              <TextInput
                disabled={disabled}
                onChange={(event) => {
                  onResetProbe();
                  onPatch({ perception_api_key: event.currentTarget.value });
                }}
                placeholder={PERCEPTION_PROBE_FALLBACK_API_KEY}
                type="password"
                value={draft.perception_api_key}
              />
            </span>
          </label>
        </div>

        <h3 className="perception-settings__group-title">{t("api.perception.captureAndReactions")}</h3>
        {localServerSupported ? (
          <div className="field-row">
            <div className="field-inline-help">
              <Switch
                aria-describedby="perception-ocr-enabled-help"
                checked={draft.perception_ocr_enabled}
                disabled={disabled}
                id="perception-ocr-enabled"
                onChange={(event) => onPatch({ perception_ocr_enabled: event.currentTarget.checked })}
              >
                {t("api.perception.ocrEnabled")}
              </Switch>
              <FieldHelpTooltip id="perception-ocr-enabled-help" text={t("api.perception.ocrEnabledHelp")} />
            </div>
          </div>
        ) : null}

        <div className="form-grid perception-settings__fields">
          <label className="field-row">
            <span className="field-row__label">{t("api.perception.captureIntervalSec")}</span>
            <span className="field-row__control">
              <NumberInput
                disabled={disabled}
                max={PERCEPTION_BOUNDS.captureIntervalSec.max}
                min={PERCEPTION_BOUNDS.captureIntervalSec.min}
                onChange={(event) =>
                  onPatch({
                    perception_capture_interval_sec: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.captureIntervalSec,
                      PERCEPTION_BOUNDS.captureIntervalSec.min,
                      PERCEPTION_BOUNDS.captureIntervalSec.max,
                    ),
                  })
                }
                step="any"
                value={draft.perception_capture_interval_sec}
              />
            </span>
          </label>

          {localServerSupported ? (
            <label className="field-row">
              <span className="field-row__label">{t("api.perception.ocrIntervalSec")}</span>
              <span className="field-row__control">
                <NumberInput
                  disabled={disabled || !draft.perception_ocr_enabled}
                  max={PERCEPTION_BOUNDS.ocrIntervalSec.max}
                  min={PERCEPTION_BOUNDS.ocrIntervalSec.min}
                  onChange={(event) =>
                    onPatch({
                      perception_ocr_interval_sec: clampFloat(
                        event.currentTarget.value,
                        PERCEPTION_DEFAULTS.ocrIntervalSec,
                        PERCEPTION_BOUNDS.ocrIntervalSec.min,
                        PERCEPTION_BOUNDS.ocrIntervalSec.max,
                      ),
                    })
                  }
                  step={0.5}
                  value={draft.perception_ocr_interval_sec}
                />
              </span>
            </label>
          ) : null}

          <label className="field-row">
            <span className="field-row__label">{t("api.perception.intervalSec")}</span>
            <span className="field-row__control">
              <NumberInput
                disabled={disabled}
                max={PERCEPTION_BOUNDS.intervalSec.max}
                min={PERCEPTION_BOUNDS.intervalSec.min}
                onChange={(event) =>
                  onPatch({
                    perception_interval_sec: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.intervalSec,
                      PERCEPTION_BOUNDS.intervalSec.min,
                      PERCEPTION_BOUNDS.intervalSec.max,
                    ),
                  })
                }
                step={0.5}
                value={draft.perception_interval_sec}
              />
            </span>
          </label>

          <label className="field-row">
            <span className="field-row__label">{t("api.perception.frameMaxSide")}</span>
            <span className="field-row__control">
              <NumberInput
                disabled={disabled}
                max={PERCEPTION_BOUNDS.frameMaxSide.max}
                min={PERCEPTION_BOUNDS.frameMaxSide.min}
                onChange={(event) =>
                  onPatch({
                    perception_frame_max_side: clampInt(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.frameMaxSide,
                      PERCEPTION_BOUNDS.frameMaxSide.min,
                      PERCEPTION_BOUNDS.frameMaxSide.max,
                    ),
                  })
                }
                step={64}
                value={draft.perception_frame_max_side}
              />
            </span>
          </label>

          <div className="field-row">
            <span className="field-row__label">
              <label className="field-row__label-text" htmlFor="perception-diff-threshold">
                {t("api.perception.diffThreshold")}
              </label>
              <FieldHelpTooltip id="perception-diff-threshold-help" text={t("api.perception.diffThresholdHelp")} />
            </span>
            <span className="field-row__control">
              <NumberInput
                aria-describedby="perception-diff-threshold-help"
                disabled={disabled}
                id="perception-diff-threshold"
                max={PERCEPTION_BOUNDS.diffThreshold.max}
                min={PERCEPTION_BOUNDS.diffThreshold.min}
                onChange={(event) =>
                  onPatch({
                    perception_diff_threshold: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.diffThreshold,
                      PERCEPTION_BOUNDS.diffThreshold.min,
                      PERCEPTION_BOUNDS.diffThreshold.max,
                    ),
                  })
                }
                step={0.005}
                value={draft.perception_diff_threshold}
              />
            </span>
          </div>

          <label className="field-row">
            <span className="field-row__label">{t("api.perception.reflexCooldownSec")}</span>
            <span className="field-row__control">
              <NumberInput
                disabled={disabled || !draft.perception_reflex_enabled}
                max={PERCEPTION_BOUNDS.reflexCooldownSec.max}
                min={PERCEPTION_BOUNDS.reflexCooldownSec.min}
                onChange={(event) =>
                  onPatch({
                    perception_reflex_cooldown_sec: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.reflexCooldownSec,
                      PERCEPTION_BOUNDS.reflexCooldownSec.min,
                      PERCEPTION_BOUNDS.reflexCooldownSec.max,
                    ),
                  })
                }
                step={0.5}
                value={draft.perception_reflex_cooldown_sec}
              />
            </span>
          </label>

          <div className="field-row">
            <span className="field-row__label">
              <label className="field-row__label-text" htmlFor="perception-salience-threshold">
                {t("api.perception.salienceThreshold")}
              </label>
              <FieldHelpTooltip
                id="perception-salience-threshold-help"
                text={t("api.perception.salienceThresholdHelp")}
              />
            </span>
            <span className="field-row__control">
              <NumberInput
                aria-describedby="perception-salience-threshold-help"
                disabled={disabled || !draft.perception_proactive_enabled}
                id="perception-salience-threshold"
                max={PERCEPTION_BOUNDS.salienceThreshold.max}
                min={PERCEPTION_BOUNDS.salienceThreshold.min}
                onChange={(event) =>
                  onPatch({
                    perception_salience_threshold: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.salienceThreshold,
                      PERCEPTION_BOUNDS.salienceThreshold.min,
                      PERCEPTION_BOUNDS.salienceThreshold.max,
                    ),
                  })
                }
                step={0.02}
                value={draft.perception_salience_threshold}
              />
            </span>
          </div>

          <div className="field-row">
            <span className="field-row__label">
              <label className="field-row__label-text" htmlFor="perception-proactive-cooldown">
                {t("api.perception.proactiveCooldownSec")}
              </label>
              <FieldHelpTooltip
                id="perception-proactive-cooldown-help"
                text={t("api.perception.proactiveCooldownHelp")}
              />
            </span>
            <span className="field-row__control">
              <NumberInput
                aria-describedby="perception-proactive-cooldown-help"
                disabled={disabled || !draft.perception_proactive_enabled}
                id="perception-proactive-cooldown"
                max={PERCEPTION_BOUNDS.proactiveCooldownSec.max}
                min={PERCEPTION_BOUNDS.proactiveCooldownSec.min}
                onChange={(event) =>
                  onPatch({
                    perception_proactive_cooldown_sec: clampFloat(
                      event.currentTarget.value,
                      PERCEPTION_DEFAULTS.proactiveCooldownSec,
                      PERCEPTION_BOUNDS.proactiveCooldownSec.min,
                      PERCEPTION_BOUNDS.proactiveCooldownSec.max,
                    ),
                  })
                }
                step={1}
                value={draft.perception_proactive_cooldown_sec}
              />
            </span>
          </div>
        </div>

        <div className="field-row">
          <span className="field-row__label">{t("api.perception.ingestEndpoint")}</span>
          <span className="field-row__control">
            <span className="api-page__model-control">
              <TextInput aria-label={t("api.perception.ingestEndpoint")} readOnly value={resolvedIngestUrl} />
              <Button
                disabled={disabled}
                icon={<Copy aria-hidden className="button__icon" />}
                onClick={() => void onCopyIngestUrl()}
              >
                {t("api.perception.copyEndpoint")}
              </Button>
            </span>
          </span>
        </div>

        {localServerSupported && recentServerLog ? (
          <div className="field-row">
            <span className="field-row__label">{t("api.perception.serverLog")}</span>
            <p className="perception-settings__log">{recentServerLog}</p>
          </div>
        ) : null}
      </div>
    </details>
  );
}
