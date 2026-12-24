import { useEffect, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

import { useI18n } from "../i18n";
import {
  resolveFormFieldDescription,
  resolveFormFieldDisabledReason,
  resolveFormFieldLabel,
  resolveFormFieldPlaceholder,
  resolveFormGroupDescription,
  resolveFormGroupTitle,
  resolveFormOptionLabel,
  type FormFieldSchema,
  type FormGroupSchema,
} from "../form-schema";
import { normalizeThemeColor } from "../theme/appTheme";
import { FieldHelpTooltip } from "./FieldHelpTooltip";
import { ColorInput, FilePicker, NumberInput, Select, TextArea, TextInput } from "./FormControls";
import { Switch } from "./Switch";
import "./SchemaDrivenForm.css";

export type SchemaErrorMap<T extends object> = Partial<Record<keyof T, string>>;

/**
 * Optional per-field control override (e.g. a model picker with a fetch button).
 * Return `undefined` to render the schema's default control.
 */
export type SchemaFieldControlRenderer<T extends object> = (input: {
  disabled: boolean;
  field: FormFieldSchema<T>;
  onChange: (next: unknown) => void;
  placeholder?: string;
  value: unknown;
}) => ReactNode | undefined;

interface SchemaDrivenFormProps<T extends object> {
  collapsedGroupIds?: string[];
  disabled?: boolean;
  errors?: SchemaErrorMap<T>;
  groups: Array<FormGroupSchema<T>>;
  onChange: (draft: T) => void;
  renderFieldControl?: SchemaFieldControlRenderer<T>;
  sectionIdPrefix?: string;
  value: T;
}

interface SchemaFieldGridProps<T extends object> {
  className?: string;
  disabled?: boolean;
  errors?: SchemaErrorMap<T>;
  group: FormGroupSchema<T>;
  onChange: (draft: T) => void;
  renderFieldControl?: SchemaFieldControlRenderer<T>;
  value: T;
}

function parseJson(text: string): unknown {
  if (!text.trim()) {
    return {};
  }
  return JSON.parse(text);
}

function formatJson(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

function resolveNumericBound<T extends object>(bound: FormFieldSchema<T>["max"] | FormFieldSchema<T>["min"], value: T) {
  return typeof bound === "function" ? bound(value) : bound;
}

function formGridClassName<T extends object>(group: FormGroupSchema<T>, className = "") {
  return ["form-grid", group.columns === 1 ? "form-grid--one" : "form-grid--two", className].filter(Boolean).join(" ");
}

export function SchemaFieldGrid<T extends object>({
  className = "",
  disabled = false,
  errors = {},
  group,
  onChange,
  renderFieldControl,
  value,
}: SchemaFieldGridProps<T>) {
  const { t } = useI18n();

  const update = <K extends keyof T>(name: K, next: T[K]) => {
    onChange({ ...value, [name]: next });
  };

  const renderField = (field: FormFieldSchema<T>, fieldLabel: string, describedBy?: string) => {
    const rawValue = value[field.name] ?? field.defaultValue;
    const fieldDisabled = disabled || Boolean(field.disabledWhen?.(value));
    const placeholder = resolveFormFieldPlaceholder(field, t);
    const common = {
      "aria-describedby": describedBy,
      disabled: fieldDisabled,
      id: String(field.name),
    };

    const custom = renderFieldControl?.({
      disabled: fieldDisabled,
      field,
      onChange: (next) => update(field.name, next as T[keyof T]),
      placeholder,
      value: rawValue,
    });
    if (custom !== undefined) {
      return custom;
    }

    if (field.type === "checkbox") {
      return (
        <Switch
          checked={Boolean(rawValue)}
          disabled={common.disabled}
          id={common.id}
          onChange={(event) => update(field.name, event.target.checked as T[keyof T])}
        />
      );
    }

    if (field.type === "select") {
      return (
        <Select
          {...common}
          onChange={(event) => update(field.name, event.target.value as T[keyof T])}
          value={String(rawValue ?? "")}
        >
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {resolveFormOptionLabel(option, t)}
            </option>
          ))}
        </Select>
      );
    }

    if (field.type === "textarea") {
      return (
        <TextArea
          {...common}
          onChange={(event) => update(field.name, event.target.value as T[keyof T])}
          placeholder={placeholder}
          value={String(rawValue ?? "")}
        />
      );
    }

    if (field.type === "json") {
      return (
        <JsonField
          disabled={fieldDisabled}
          id={String(field.name)}
          onChange={(next) => update(field.name, next as T[keyof T])}
          value={rawValue}
        />
      );
    }

    if (field.type === "file") {
      return (
        <FilePicker
          {...common}
          onChange={(event) => update(field.name, event.target.value as T[keyof T])}
          onPathChange={(path) => update(field.name, path as T[keyof T])}
          pickLabel={field.pathKind === "directory" ? t("common.chooseFolder") : t("common.chooseFile")}
          pickerMode={field.pathKind ?? "file"}
          pickerTitle={fieldLabel}
          placeholder={placeholder}
          value={String(rawValue ?? "")}
        />
      );
    }

    if (field.type === "number" || field.type === "integer") {
      const max = resolveNumericBound(field.max, value);
      const min = resolveNumericBound(field.min, value);
      return (
        <NumberInput
          {...common}
          max={max}
          min={min}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const next =
              field.type === "integer" ? Number.parseInt(event.target.value, 10) : Number(event.target.value);
            update(field.name, (Number.isNaN(next) ? 0 : next) as T[keyof T]);
          }}
          step={field.step}
          value={Number(rawValue ?? 0)}
        />
      );
    }

    if (field.type === "color") {
      const colorValue = normalizeThemeColor(String(rawValue ?? ""));
      return (
        <div className="input-group">
          <ColorInput
            {...common}
            onChange={(event) => update(field.name, event.target.value as T[keyof T])}
            value={colorValue}
          />
          <span aria-hidden className="swatch" style={{ background: colorValue }} />
        </div>
      );
    }

    return (
      <TextInput
        {...common}
        onChange={(event) => update(field.name, event.target.value as T[keyof T])}
        placeholder={placeholder}
        type={field.type === "password" ? "password" : field.type === "url" ? "url" : "text"}
        value={String(rawValue ?? "")}
      />
    );
  };

  const groupDescription = resolveFormGroupDescription(group, t);

  return (
    <>
      {groupDescription ? <p className="section__description">{groupDescription}</p> : null}
      <div className={formGridClassName(group, className)}>
        {group.fields.map((field) => {
          if (field.visibleWhen && !field.visibleWhen(value)) {
            return null;
          }
          const fieldLabel = resolveFormFieldLabel(field, t);
          const fieldDescription = resolveFormFieldDescription(field, t);
          const disabledReason = field.disabledWhen?.(value)
            ? resolveFormFieldDisabledReason(field, value, t)
            : undefined;
          const fullWidth = field.span === "full" || field.nested || field.type === "json" || field.type === "textarea";
          const rowClassName = [
            "field-row",
            fullWidth ? "field-row--full" : "",
            field.nested ? "field-row--nested" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const fieldId = String(field.name);
          const descriptionId = `${String(field.name)}-description`;
          const errorId = `${String(field.name)}-error`;
          const helpId = `${String(field.name)}-help`;
          const describedBy =
            [fieldDescription ? descriptionId : "", errors[field.name] ? errorId : "", disabledReason ? helpId : ""]
              .filter(Boolean)
              .join(" ") || undefined;
          return (
            <div className={rowClassName} key={fieldId}>
              <span className="field-row__label">
                <label className="field-row__label-text" htmlFor={fieldId}>
                  {fieldLabel}
                </label>
                <FieldHelpTooltip id={descriptionId} text={fieldDescription} />
              </span>
              <span className="field-row__control">
                {renderField(field, fieldLabel, describedBy)}
                {errors[field.name] ? (
                  <span className="field-error" id={errorId}>
                    {errors[field.name]}
                  </span>
                ) : null}
                {disabledReason ? (
                  <span className="field-row__help" id={helpId}>
                    {disabledReason}
                  </span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function SchemaDrivenForm<T extends object>({
  collapsedGroupIds = [],
  disabled = false,
  errors = {},
  groups,
  onChange,
  renderFieldControl,
  sectionIdPrefix = "",
  value,
}: SchemaDrivenFormProps<T>) {
  const { t } = useI18n();

  return (
    <div className="settings-grid">
      {groups.map((group) => {
        const groupTitle = resolveFormGroupTitle(group, t);
        const sectionId = sectionIdPrefix ? `${sectionIdPrefix}${group.id}` : undefined;
        const sectionClassName = ["section", "schema-section", sectionId ? "page-section-anchor" : ""]
          .filter(Boolean)
          .join(" ");
        const fields = (
          <SchemaFieldGrid
            disabled={disabled}
            errors={errors}
            group={group}
            onChange={onChange}
            renderFieldControl={renderFieldControl}
            value={value}
          />
        );

        if (collapsedGroupIds.includes(group.id)) {
          return (
            <details className={sectionClassName} id={sectionId} key={group.id}>
              <summary className="schema-section__summary">{groupTitle}</summary>
              {fields}
            </details>
          );
        }

        return (
          <section className={sectionClassName} id={sectionId} key={group.id}>
            <div className="section__header">
              <h2 className="section__title">{groupTitle}</h2>
            </div>
            {fields}
          </section>
        );
      })}
    </div>
  );
}

function JsonField({
  disabled,
  id,
  onChange,
  value,
}: {
  disabled: boolean;
  id: string;
  onChange: (value: unknown) => void;
  value: unknown;
}) {
  const [text, setText] = useState(() => formatJson(value));
  const [error, setError] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setText(formatJson(value));
  }, [value]);

  const handleCommit = () => {
    try {
      onChange(parseJson(text));
      setError("");
    } catch {
      setError(t("form.jsonInvalid"));
    }
  };

  return (
    <>
      <TextArea
        className={error ? "textarea--error" : ""}
        disabled={disabled}
        id={id}
        onBlur={handleCommit}
        onChange={(event) => setText(event.target.value)}
        spellCheck={false}
        value={text}
      />
      {error ? <div className="field-error">{error}</div> : null}
    </>
  );
}
