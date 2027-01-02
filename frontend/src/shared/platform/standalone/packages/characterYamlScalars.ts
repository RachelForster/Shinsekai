/**
 * Scalar tokenizing, escape handling, block scalars, and PyYAML multi-line scalar folding
 * for Shinsekai's zero-dependency YAML subset parser.
 */

export interface YamlLine {
  indent: number;
  text: string;
  raw: string;
}

type FoldSegment = { blank: true } | { blank?: false; text: string; joinNoSpace?: boolean };

export function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble && ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line;
}

function unquoteDoubleInner(inner: string): string {
  let out = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== "\\" || i + 1 >= inner.length) {
      out += ch;
      continue;
    }
    const next = inner[i + 1];
    i += 1;
    switch (next) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case "\\":
        out += "\\";
        break;
      case '"':
        out += '"';
        break;
      case "'":
        out += "'";
        break;
      case "0":
        out += "\0";
        break;
      case "x": {
        const hex = inner.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
        }
        break;
      }
      case "u": {
        const hex = inner.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        }
        break;
      }
      default:
        out += next;
        break;
    }
  }
  return out;
}

function unquoteDouble(raw: string): string {
  return unquoteDoubleInner(raw.slice(1, -1));
}

function splitTopLevelCommas(inner: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depthBracket = 0;
  let depthBrace = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inDouble && ch === "\\") {
      current += inner.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && inner[i + 1] === "'") {
        current += "''";
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === "[") depthBracket += 1;
      else if (ch === "]") depthBracket -= 1;
      else if (ch === "{") depthBrace += 1;
      else if (ch === "}") depthBrace -= 1;
      else if (ch === "," && depthBracket === 0 && depthBrace === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

export function findUnquotedColon(text: string): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inDouble && ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && text[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === text.length || /\s/.test(text[i + 1])) {
        return i;
      }
    }
  }
  return -1;
}

export function parseScalar(raw: string): unknown {
  const value = raw.trim();
  if (!value || value === "null" || value === "Null" || value === "NULL" || value === "~") {
    return null;
  }
  if (value === "true" || value === "True" || value === "TRUE") return true;
  if (value === "false" || value === "False" || value === "FALSE") return false;
  if (value === "[]") return [];
  if (value === "{}") return {};

  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return unquoteDouble(value);
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelCommas(inner).map((item) => parseScalar(item));
  }
  if (value.startsWith("{") && value.endsWith("}")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return {};
    const obj: Record<string, unknown> = {};
    for (const pair of splitTopLevelCommas(inner)) {
      const colonIdx = findUnquotedColon(pair);
      if (colonIdx > 0) {
        const key = String(parseScalar(pair.slice(0, colonIdx)));
        obj[key] = parseScalar(pair.slice(colonIdx + 1));
      }
    }
    return obj;
  }
  return value;
}

export function tokenizeYamlLines(source: string): YamlLine[] {
  const rawLines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const result: YamlLine[] = [];
  for (const raw of rawLines) {
    const cleaned = stripInlineComment(raw);
    if (!cleaned.trim() || cleaned.trim() === "---" || cleaned.trim() === "...") {
      result.push({ indent: -1, text: "", raw });
      continue;
    }
    const indent = cleaned.search(/\S|$/);
    result.push({
      indent,
      text: cleaned.slice(indent),
      raw,
    });
  }
  return result;
}

export function parseBlockScalar(
  lines: YamlLine[],
  startIndex: number,
  parentIndent: number,
  style: string,
): { value: string; nextIndex: number } {
  const isFolded = style.startsWith(">");
  const chomp = style.endsWith("-") ? "strip" : style.endsWith("+") ? "keep" : "clip";
  const collected: string[] = [];
  let blockIndent: number | null = null;
  let i = startIndex;

  while (i < lines.length) {
    const rawLine = lines[i].raw;
    if (!rawLine.trim()) {
      collected.push("");
      i += 1;
      continue;
    }
    const indent = rawLine.search(/\S|$/);
    if (blockIndent === null) {
      if (indent <= parentIndent) break;
      blockIndent = indent;
    } else if (indent < blockIndent) {
      break;
    }
    collected.push(rawLine.slice(blockIndent));
    i += 1;
  }

  let end = collected.length;
  if (chomp !== "keep") {
    while (end > 0 && collected[end - 1] === "") {
      end -= 1;
    }
  }
  const sliced = collected.slice(0, end);
  let text = isFolded
    ? sliced
        .map((line) => (line === "" ? "\n" : line))
        .join(" ")
        .replace(/ \n /g, "\n")
    : sliced.join("\n");

  if (chomp === "clip" && sliced.length > 0) {
    text += "\n";
  }
  return { value: text, nextIndex: i };
}

function findSingleQuoteEnd(text: string, openIndex: number): number {
  for (let i = openIndex + 1; i < text.length; i += 1) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") {
        i += 1;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function findDoubleQuoteEnd(text: string, openIndex: number): number {
  for (let i = openIndex + 1; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === '"') {
      return i;
    }
  }
  return -1;
}

function endsWithUnescapedBackslash(text: string): boolean {
  let count = 0;
  for (let i = text.length - 1; i >= 0 && text[i] === "\\"; i -= 1) {
    count += 1;
  }
  return count % 2 === 1;
}

function foldFlowSegments(segments: FoldSegment[]): string {
  if (segments.length === 0) return "";
  const first = segments[0];
  let out = first.blank ? "" : first.text;
  let prevJoinNoSpace = !first.blank && Boolean(first.joinNoSpace);
  let blankCount = first.blank ? 1 : 0;

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.blank) {
      blankCount += 1;
      continue;
    }
    const sep = blankCount > 0 ? "\n".repeat(blankCount) : prevJoinNoSpace ? "" : " ";
    out += sep + seg.text;
    blankCount = 0;
    prevJoinNoSpace = Boolean(seg.joinNoSpace);
  }
  return out;
}

function parseMultilineSingleQuoted(
  lines: YamlLine[],
  startIndex: number,
  firstRest: string,
): { value: string; nextIndex: number } {
  const segments: FoldSegment[] = [{ text: firstRest.slice(1).trimEnd() }];
  let i = startIndex + 1;

  while (i < lines.length) {
    const rawLine = lines[i].raw;
    if (!rawLine.trim()) {
      segments.push({ blank: true });
      i += 1;
      continue;
    }
    const trimmedStart = rawLine.trimStart();
    const closePos = findSingleQuoteEnd(trimmedStart, -1);
    if (closePos >= 0) {
      segments.push({ text: trimmedStart.slice(0, closePos) });
      return {
        value: foldFlowSegments(segments).replace(/''/g, "'"),
        nextIndex: i + 1,
      };
    }
    segments.push({ text: trimmedStart.trimEnd() });
    i += 1;
  }

  return {
    value: foldFlowSegments(segments).replace(/''/g, "'"),
    nextIndex: lines.length,
  };
}

function pushDoubleContinuationSegment(segments: FoldSegment[], trimmedLine: string): void {
  const line = trimmedLine.trimEnd();
  if (endsWithUnescapedBackslash(line)) {
    segments.push({ text: line.slice(0, -1), joinNoSpace: true });
  } else {
    segments.push({ text: line });
  }
}

function parseMultilineDoubleQuoted(
  lines: YamlLine[],
  startIndex: number,
  firstRest: string,
): { value: string; nextIndex: number } {
  const segments: FoldSegment[] = [];
  pushDoubleContinuationSegment(segments, firstRest.slice(1));
  let i = startIndex + 1;

  while (i < lines.length) {
    const rawLine = lines[i].raw;
    if (!rawLine.trim()) {
      segments.push({ blank: true });
      i += 1;
      continue;
    }
    const trimmedStart = rawLine.trimStart();
    const closePos = findDoubleQuoteEnd(trimmedStart, -1);
    if (closePos >= 0) {
      segments.push({ text: trimmedStart.slice(0, closePos) });
      return {
        value: unquoteDoubleInner(foldFlowSegments(segments)),
        nextIndex: i + 1,
      };
    }
    pushDoubleContinuationSegment(segments, trimmedStart);
    i += 1;
  }

  return {
    value: unquoteDoubleInner(foldFlowSegments(segments)),
    nextIndex: lines.length,
  };
}

function parseMultilinePlainScalar(
  lines: YamlLine[],
  startIndex: number,
  parentIndent: number,
  firstRest: string,
): { value: unknown; nextIndex: number } {
  const segments: FoldSegment[] = [{ text: firstRest.trimEnd() }];
  const pendingBlanks: FoldSegment[] = [];
  let lastConsumed = startIndex;

  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.indent < 0) {
      if (line.raw.trim()) {
        // Standalone comment or document marker terminates a plain scalar
        break;
      }
      pendingBlanks.push({ blank: true });
      continue;
    }
    if (line.indent <= parentIndent) break;
    if (line.text === "-" || line.text.startsWith("- ")) break;
    if (findUnquotedColon(line.text) >= 0) break;

    if (pendingBlanks.length > 0) {
      segments.push(...pendingBlanks);
      pendingBlanks.length = 0;
    }
    segments.push({ text: line.text.trimEnd() });
    lastConsumed = i;
  }

  if (segments.length === 1) {
    return { value: parseScalar(firstRest), nextIndex: startIndex + 1 };
  }
  return { value: foldFlowSegments(segments), nextIndex: lastConsumed + 1 };
}

export function parseInlineOrMultilineScalar(
  lines: YamlLine[],
  startIndex: number,
  parentIndent: number,
  firstRest: string,
): { value: unknown; nextIndex: number } {
  if (firstRest.startsWith("'") && findSingleQuoteEnd(firstRest, 0) < 0) {
    return parseMultilineSingleQuoted(lines, startIndex, firstRest);
  }
  if (firstRest.startsWith('"') && findDoubleQuoteEnd(firstRest, 0) < 0) {
    return parseMultilineDoubleQuoted(lines, startIndex, firstRest);
  }
  if (
    !firstRest.startsWith("'") &&
    !firstRest.startsWith('"') &&
    !firstRest.startsWith("[") &&
    !firstRest.startsWith("{")
  ) {
    return parseMultilinePlainScalar(lines, startIndex, parentIndent, firstRest);
  }
  return { value: parseScalar(firstRest), nextIndex: startIndex + 1 };
}
