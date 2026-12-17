import type { AdapterExtraFieldCondition, AdapterExtraFieldSchema } from "./types";
import type { FieldKind, FormGroupSchema } from "../../shared/form-schema";
import { isMessageKey } from "../../shared/i18n";

export type AdapterExtraFormValues = Record<string, unknown>;

export const ADVANCED_ADAPTER_SECTION = "advanced";

export interface AdapterExtraFormGroupOptions {
  disabledKeys?: string[];
  disabledReason?: string;
  id: string;
  schema: Record<string, AdapterExtraFieldSchema>;
  /** Only the fields of this section; the main fields when left out. */
  section?: string;
  title: string;
  /** The values in the form, for choices offered only under some of them. */
  values?: AdapterExtraFormValues;
}

export function adapterConditionHolds(
  condition: AdapterExtraFieldCondition | undefined,
  values: AdapterExtraFormValues,
): boolean {
  if (!condition) {
    return true;
  }
  const value = String(values[condition.field] ?? "")
    .trim()
    .toLowerCase();
  const startsWithAny = (prefixes: string[]) => prefixes.some((prefix) => value.startsWith(prefix.toLowerCase()));
  if (condition.prefixes?.length && !startsWithAny(condition.prefixes)) {
    return false;
  }
  return !(condition.notPrefixes?.length && startsWithAny(condition.notPrefixes));
}

/** The choices offered with these values (all of them when none is). */
export function offeredAdapterChoices(field: AdapterExtraFieldSchema, values: AdapterExtraFormValues): string[] {
  const choices = field.choices ?? [];
  const offered = choices.filter((choice) => adapterConditionHolds(field.choiceWhen?.[choice], values));
  return offered.length ? offered : choices;
}

/** ``value`` when it is offered, else the first offered choice: the one the backend uses too. */
export function effectiveAdapterChoice(
  field: AdapterExtraFieldSchema,
  value: unknown,
  values: AdapterExtraFormValues,
): unknown {
  if (!field.choiceWhen || !field.choices?.length) {
    return value;
  }
  const offered = offeredAdapterChoices(field, values);
  return offered.includes(String(value)) ? value : offered[0];
}

function adapterFieldType(field: AdapterExtraFieldSchema) {
  return String(field.type || "str").toLowerCase();
}

export function defaultAdapterExtraValue(field: AdapterExtraFieldSchema): unknown {
  const type = adapterFieldType(field);
  if (field.default !== undefined) {
    return field.default;
  }
  if (type === "bool") {
    return false;
  }
  if (type === "int" || type === "float") {
    return 0;
  }
  return "";
}

function adapterFieldKind(field: AdapterExtraFieldSchema): FieldKind {
  const type = adapterFieldType(field);
  if (Array.isArray(field.choices) && field.choices.length) {
    return "select";
  }
  if (type === "bool") {
    return "checkbox";
  }
  if (type === "int") {
    return "integer";
  }
  if (type === "float") {
    return "number";
  }
  return field.secret ? "password" : "text";
}

/** Schema entries in display order: each field with a known ``parentKey`` right after its parent. */
function orderedAdapterFields(
  schema: Record<string, AdapterExtraFieldSchema>,
): Array<[string, AdapterExtraFieldSchema, "child" | "parent" | "plain"]> {
  const entries = Object.entries(schema);
  const parentOf = (field: AdapterExtraFieldSchema) =>
    field.parentKey && field.parentKey in schema ? field.parentKey : undefined;
  const ordered: Array<[string, AdapterExtraFieldSchema, "child" | "parent" | "plain"]> = [];
  for (const [key, field] of entries) {
    if (parentOf(field)) {
      continue;
    }
    const children = entries.filter(([childKey, child]) => childKey !== key && parentOf(child) === key);
    ordered.push([key, field, children.length ? "parent" : "plain"]);
    for (const [childKey, child] of children) {
      ordered.push([childKey, child, "child"]);
    }
  }
  return ordered;
}

function choiceOptions(field: AdapterExtraFieldSchema, values: AdapterExtraFormValues) {
  return (field.choices ? offeredAdapterChoices(field, values) : undefined)?.map((choice) => {
    const labelKey = field.choiceLabelKeys?.[choice];
    return labelKey && isMessageKey(labelKey)
      ? { label: choice, labelKey, value: choice }
      : { label: choice, value: choice };
  });
}

export function adapterExtraSchemaToFormGroup({
  disabledKeys = [],
  disabledReason,
  id,
  schema,
  section,
  title,
  values = {},
}: AdapterExtraFormGroupOptions): FormGroupSchema<AdapterExtraFormValues> {
  const disabledKeySet = new Set(disabledKeys);
  const inSection = ([, field]: [string, AdapterExtraFieldSchema, unknown]) => (field.section || undefined) === section;
  return {
    columns: 2,
    fields: orderedAdapterFields(schema)
      .filter(inSection)
      .map(([key, field, role]) => {
        const type = adapterFieldType(field);
        const labelKey = field.labelKey && isMessageKey(field.labelKey) ? field.labelKey : undefined;
        const descriptionKey =
          field.descriptionKey && isMessageKey(field.descriptionKey) ? field.descriptionKey : undefined;
        const placeholderKey =
          field.placeholderKey && isMessageKey(field.placeholderKey) ? field.placeholderKey : undefined;
        return {
          defaultValue: defaultAdapterExtraValue(field),
          description: field.description,
          descriptionKey,
          disabledReason: disabledKeySet.has(key) ? disabledReason : undefined,
          disabledWhen: disabledKeySet.has(key) ? () => true : undefined,
          label: field.label || key,
          labelKey,
          max: field.max,
          min: field.min,
          name: key,
          nested: role === "child" ? true : undefined,
          options: choiceOptions(field, values),
          placeholder: field.placeholder,
          placeholderKey,
          span: role === "plain" ? undefined : "full",
          step: field.step ?? (type === "int" ? 1 : type === "float" ? 0.01 : undefined),
          type: adapterFieldKind(field),
          visibleWhen: field.visibleWhen
            ? (draft: AdapterExtraFormValues) => adapterConditionHolds(field.visibleWhen, draft)
            : undefined,
        };
      }),
    id,
    title,
  };
}
