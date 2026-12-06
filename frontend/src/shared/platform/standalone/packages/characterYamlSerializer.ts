/**
 * YAML serializer helpers for exporting Shinsekai `character.yaml` / `background.yaml`.
 */

function formatYamlKey(key: string): string {
  if (/^[A-Za-z0-9_.-]+$/.test(key)) {
    return key;
  }
  return JSON.stringify(key);
}

function serializeYamlValue(value: unknown, indent: number): string {
  const pad = " ".repeat(indent);
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "string") {
    if (value.includes("\n")) {
      const hasTrailingNewline = value.endsWith("\n");
      const trimmedEnd = hasTrailingNewline ? value.slice(0, -1) : value;
      const header = hasTrailingNewline ? "|" : "|-";
      const lines = trimmedEnd.split("\n").map((line) => `${" ".repeat(indent + 2)}${line}`);
      return `${header}\n${lines.join("\n")}`;
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value
      .map((item) => {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const entries = Object.entries(item as Record<string, unknown>);
          if (entries.length === 0) return `${pad}- {}`;
          const [firstKey, firstVal] = entries[0];
          const firstRendered = serializeYamlValue(firstVal, indent + 2);
          const firstLine =
            typeof firstVal === "object" &&
            firstVal !== null &&
            ((Array.isArray(firstVal) && firstVal.length > 0) ||
              (!Array.isArray(firstVal) && Object.keys(firstVal).length > 0))
              ? `${pad}- ${formatYamlKey(firstKey)}:\n${firstRendered}`
              : `${pad}- ${formatYamlKey(firstKey)}: ${firstRendered}`;
          const restLines = entries.slice(1).map(([k, v]) => {
            const subPad = " ".repeat(indent + 2);
            const rendered = serializeYamlValue(v, indent + 4);
            const isMultilineContainer =
              (typeof v === "object" &&
                v !== null &&
                ((Array.isArray(v) && v.length > 0) || (!Array.isArray(v) && Object.keys(v).length > 0))) ||
              (typeof v === "string" && v.includes("\n"));
            if (typeof v === "string" && v.includes("\n")) {
              const block = serializeYamlValue(v, indent + 2);
              return `${subPad}${formatYamlKey(k)}: ${block}`;
            }
            return isMultilineContainer
              ? `${subPad}${formatYamlKey(k)}:\n${rendered}`
              : `${subPad}${formatYamlKey(k)}: ${rendered}`;
          });
          return [firstLine, ...restLines].join("\n");
        }
        return `${pad}- ${serializeYamlValue(item, indent + 2)}`;
      })
      .join("\n");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return entries
      .map(([k, v]) => {
        if (typeof v === "string" && v.includes("\n")) {
          return `${pad}${formatYamlKey(k)}: ${serializeYamlValue(v, indent)}`;
        }
        const rendered = serializeYamlValue(v, indent + 2);
        const isMultilineContainer =
          typeof v === "object" &&
          v !== null &&
          ((Array.isArray(v) && v.length > 0) || (!Array.isArray(v) && Object.keys(v).length > 0));
        return isMultilineContainer
          ? `${pad}${formatYamlKey(k)}:\n${rendered}`
          : `${pad}${formatYamlKey(k)}: ${rendered}`;
      })
      .join("\n");
  }
  return JSON.stringify(String(value));
}

export function stringifyCharacterYaml(characters: Array<Record<string, unknown>>): string {
  return `${serializeYamlValue(characters, 0)}\n`;
}
