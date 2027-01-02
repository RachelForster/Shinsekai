import {
  ADVANCED_ADAPTER_SECTION,
  adapterConditionHolds,
  adapterExtraSchemaToFormGroup,
  defaultAdapterExtraValue,
  effectiveAdapterChoice,
  type AdapterExtraFormValues,
} from "../../entities/config/schema";
import type { AdapterExtraFieldSchema } from "../../entities/config/types";
import { useOptionalI18n } from "../../shared/i18n";
import { SchemaFieldGrid } from "../../shared/ui";
import "./AdapterExtraForm.css";

interface AdapterExtraFormProps {
  disabled?: boolean;
  /** Fields drawn elsewhere: their values still decide which other fields show. */
  hiddenKeys?: readonly string[];
  modelUnsupportedThinking?: boolean;
  onChange: (key: string, value: unknown) => void;
  schema: Record<string, AdapterExtraFieldSchema>;
  values: Record<string, unknown>;
}

export function AdapterExtraForm({
  disabled,
  hiddenKeys,
  modelUnsupportedThinking = false,
  onChange,
  schema,
  values,
}: AdapterExtraFormProps) {
  const { t } = useOptionalI18n();
  const entries = Object.entries(schema);
  if (!entries.length) {
    return null;
  }

  const disabledKeys = modelUnsupportedThinking ? ["thinking_enabled", "reasoning_effort"] : [];
  // Every value of the adapter is kept, also those of fields another form draws (the voice
  // settings split one adapter's fields over several forms), so conditions on them still hold.
  const storedValues = entries.reduce<AdapterExtraFormValues>(
    (accumulator, [key, field]) => {
      accumulator[key] = values[key] ?? defaultAdapterExtraValue(field);
      if (modelUnsupportedThinking && key === "thinking_enabled") {
        accumulator[key] = false;
      }
      return accumulator;
    },
    { ...values } as AdapterExtraFormValues,
  );
  // A choice the other values rule out shows as the one used in its place.
  const displayValues = entries.reduce<AdapterExtraFormValues>(
    (accumulator, [key, field]) => {
      accumulator[key] = effectiveAdapterChoice(field, storedValues[key], storedValues);
      return accumulator;
    },
    { ...storedValues },
  );
  const hidden = new Set(hiddenKeys ?? []);
  const groupFor = (section?: string) => {
    const group = adapterExtraSchemaToFormGroup({
      disabledKeys,
      disabledReason: t("ops.api.extra.thinkingUnsupported"),
      id: section ? `adapter-extra-${section}` : "adapter-extra",
      schema,
      section,
      title: t("ops.api.extra.title"),
      values: displayValues,
    });
    return hidden.size ? { ...group, fields: group.fields.filter((field) => !hidden.has(String(field.name))) } : group;
  };
  const handleChange = (nextValues: AdapterExtraFormValues) => {
    for (const [key, value] of Object.entries(nextValues)) {
      if (!Object.is(value, displayValues[key])) {
        onChange(key, value);
        return;
      }
    }
  };
  const showAdvanced = entries.some(
    ([, field]) =>
      field.section === ADVANCED_ADAPTER_SECTION && adapterConditionHolds(field.visibleWhen, displayValues),
  );

  return (
    <>
      <SchemaFieldGrid
        className="api-extra-grid"
        disabled={disabled}
        group={groupFor()}
        onChange={handleChange}
        value={displayValues}
      />
      {showAdvanced ? (
        <details className="api-extra-advanced">
          <summary className="api-extra-advanced__summary">{t("ops.api.extra.advanced")}</summary>
          <SchemaFieldGrid
            className="api-extra-grid api-extra-advanced__grid"
            disabled={disabled}
            group={groupFor(ADVANCED_ADAPTER_SECTION)}
            onChange={handleChange}
            value={displayValues}
          />
        </details>
      ) : null}
    </>
  );
}
