/**
 * Zero-dependency YAML subset parser & serializer tailored for Shinsekai `character.yaml` / `background.yaml`.
 * Handles PyYAML output (top-level list, nested dicts/lists, block literal/folded multiline
 * strings, wrapped plain/single/double quoted scalars, booleans, numbers, nulls, and JSON flow).
 */

import {
  type YamlLine,
  findUnquotedColon,
  parseBlockScalar,
  parseInlineOrMultilineScalar,
  parseScalar,
  tokenizeYamlLines,
} from "./characterYamlScalars";

export { stringifyCharacterYaml } from "./characterYamlSerializer";

function skipBlanks(lines: YamlLine[], index: number): number {
  let i = index;
  while (i < lines.length && lines[i].indent < 0) {
    i += 1;
  }
  return i;
}

function parseNode(lines: YamlLine[], startIndex: number, minIndent: number): { value: unknown; nextIndex: number } {
  const idx = skipBlanks(lines, startIndex);
  if (idx >= lines.length || lines[idx].indent < minIndent) {
    return { value: null, nextIndex: idx };
  }
  const line = lines[idx];
  if (line.text === "-" || line.text.startsWith("- ")) {
    return parseSequence(lines, idx, line.indent);
  }
  if (findUnquotedColon(line.text) >= 0) {
    return parseMapping(lines, idx, line.indent);
  }
  return { value: parseScalar(line.text), nextIndex: idx + 1 };
}

function parseSequence(
  lines: YamlLine[],
  startIndex: number,
  seqIndent: number,
): { value: unknown[]; nextIndex: number } {
  const items: unknown[] = [];
  let i = startIndex;

  while (i < lines.length) {
    i = skipBlanks(lines, i);
    if (i >= lines.length) break;
    const line = lines[i];
    if (line.indent !== seqIndent) break;
    if (!(line.text === "-" || line.text.startsWith("- "))) break;

    const afterDash = line.text.slice(1).trim();
    if (!afterDash) {
      const nested = parseNode(lines, i + 1, seqIndent + 1);
      items.push(nested.value);
      i = nested.nextIndex;
      continue;
    }

    if (/^[|>][+-]?$/.test(afterDash)) {
      const block = parseBlockScalar(lines, i + 1, seqIndent, afterDash);
      items.push(block.value);
      i = block.nextIndex;
      continue;
    }

    const colonPos = findUnquotedColon(afterDash);
    if (colonPos >= 0) {
      // Sequence item begins an inline mapping on the "- key: val" line
      const itemIndent = seqIndent + 2;
      const synthetic: YamlLine[] = [
        ...lines.slice(0, i),
        { indent: itemIndent, text: afterDash, raw: `${" ".repeat(itemIndent)}${afterDash}` },
        ...lines.slice(i + 1),
      ];
      const mapResult = parseMapping(synthetic, i, itemIndent);
      items.push(mapResult.value);
      i = mapResult.nextIndex;
      continue;
    }

    const scalar = parseInlineOrMultilineScalar(lines, i, seqIndent, afterDash);
    items.push(scalar.value);
    i = scalar.nextIndex;
  }

  return { value: items, nextIndex: i };
}

function parseMapping(
  lines: YamlLine[],
  startIndex: number,
  mapIndent: number,
): { value: Record<string, unknown>; nextIndex: number } {
  const obj: Record<string, unknown> = {};
  let i = startIndex;

  while (i < lines.length) {
    i = skipBlanks(lines, i);
    if (i >= lines.length) break;
    const line = lines[i];
    if (line.indent !== mapIndent) break;
    if (line.text === "-" || line.text.startsWith("- ")) break;

    const colonPos = findUnquotedColon(line.text);
    if (colonPos < 0) break;

    const key = String(parseScalar(line.text.slice(0, colonPos)));
    const rest = line.text.slice(colonPos + 1).trim();

    if (!rest) {
      const nextIdx = skipBlanks(lines, i + 1);
      if (nextIdx >= lines.length) {
        obj[key] = null;
        i = nextIdx;
      } else if (lines[nextIdx].indent > mapIndent) {
        const nested = parseNode(lines, nextIdx, lines[nextIdx].indent);
        obj[key] = nested.value;
        i = nested.nextIndex;
      } else if (
        lines[nextIdx].indent === mapIndent &&
        (lines[nextIdx].text === "-" || lines[nextIdx].text.startsWith("- "))
      ) {
        // PyYAML often aligns list dashes at the same indent as the parent key
        const seq = parseSequence(lines, nextIdx, mapIndent);
        obj[key] = seq.value;
        i = seq.nextIndex;
      } else {
        obj[key] = null;
        i = nextIdx;
      }
      continue;
    }

    if (/^[|>][+-]?$/.test(rest)) {
      const block = parseBlockScalar(lines, i + 1, mapIndent, rest);
      obj[key] = block.value;
      i = block.nextIndex;
      continue;
    }

    const scalar = parseInlineOrMultilineScalar(lines, i, mapIndent, rest);
    obj[key] = scalar.value;
    i = scalar.nextIndex;
  }

  return { value: obj, nextIndex: i };
}

export function parseYaml(source: string): unknown {
  const trimmed = source.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Fall through to YAML parser
    }
  }
  const lines = tokenizeYamlLines(source);
  return parseNode(lines, 0, 0).value;
}
