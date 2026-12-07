export interface LorebookEntry {
  keys: string[];
  secondaryKeys: string[];
  content: string;
  comment: string;
  name: string;
  constant: boolean;
  insertionOrder: number;
  uid: string;
}

export interface ParsedLorebook {
  name: string;
  description: string;
  entries: LorebookEntry[];
  skippedDisabled: number;
  skippedEmpty: number;
}

const MACRO_RE = /\{\{char\}\}|<char>|<bot>/gi;
const CHAT_HISTORY_KEYS = new Set(["messages", "history", "historyEntries", "branches"]);
const LOREBOOK_META_KEYS = new Set([
  "spec",
  "scan_depth",
  "scanDepth",
  "token_budget",
  "tokenBudget",
  "recursive_scanning",
  "recursiveScanning",
  "extensions",
]);
const LOREBOOK_ENTRY_SIGNAL_KEYS = new Set([
  "key",
  "keys",
  "keysecondary",
  "secondary_keys",
  "uid",
  "constant",
  "insertion_order",
  "order",
  "selective",
  "disable",
  "enabled",
  "comment",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function substituteCardMacros(text: string, charName: string): string {
  const cleanName = String(charName ?? "").trim();
  if (!cleanName || !text) {
    return text;
  }
  return text.replace(MACRO_RE, () => cleanName);
}

function normalizeKeyList(raw: unknown): string[] {
  let candidates: string[] = [];
  if (typeof raw === "string") {
    candidates = raw.split(",");
  } else if (Array.isArray(raw)) {
    candidates = raw.map((item) => String(item ?? ""));
  } else {
    return [];
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const cleaned = candidate.trim();
    if (!cleaned) continue;
    const folded = cleaned.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    normalized.push(cleaned);
  }
  return normalized;
}

function looksLikeLorebookEntry(entry: unknown): entry is Record<string, unknown> {
  if (!isRecord(entry)) return false;
  if (typeof entry.content !== "string" && typeof entry.entry !== "string") return false;
  return Object.keys(entry).some((key) => LOREBOOK_ENTRY_SIGNAL_KEYS.has(key));
}

function unwrapLorebookContainer(payload: Record<string, unknown>): Record<string, unknown> {
  const spec = String(payload.spec ?? "")
    .trim()
    .toLowerCase();
  if (spec.startsWith("lorebook") && isRecord(payload.data) && "entries" in payload.data) {
    return payload.data;
  }
  return payload;
}

export function isLorebookPayload(payload: unknown): payload is Record<string, unknown> {
  if (!isRecord(payload)) return false;
  const spec = String(payload.spec ?? "")
    .trim()
    .toLowerCase();
  if (spec.startsWith("lorebook") && isRecord(payload.data)) {
    const entries = payload.data.entries;
    return Array.isArray(entries) || isRecord(entries);
  }
  if (Object.keys(payload).some((key) => CHAT_HISTORY_KEYS.has(key))) {
    return false;
  }
  if (!("entries" in payload)) {
    return false;
  }
  const { entries } = payload;
  if (Array.isArray(entries)) {
    if (entries.length > 0) return entries.some(looksLikeLorebookEntry);
    return Object.keys(payload).some((key) => LOREBOOK_META_KEYS.has(key)) || typeof payload.name === "string";
  }
  if (isRecord(entries)) {
    const values = Object.values(entries).filter(isRecord);
    if (values.length > 0) return values.some(looksLikeLorebookEntry);
    if (Object.keys(entries).length === 0) {
      return Object.keys(payload).some((key) => LOREBOOK_META_KEYS.has(key)) || typeof payload.name === "string";
    }
  }
  return false;
}

function orderedRawEntries(rawEntries: unknown): unknown[] {
  if (Array.isArray(rawEntries)) return rawEntries;
  if (!isRecord(rawEntries)) return [];
  const keys = Object.keys(rawEntries);
  if (keys.length > 0 && keys.every((k) => /^-?\d+$/.test(k.trim()))) {
    return keys
      .slice()
      .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
      .map((k) => rawEntries[k]);
  }
  return Object.values(rawEntries);
}

export function parseLorebookPayload(payload: unknown, fallbackName = ""): ParsedLorebook {
  if (!isRecord(payload)) {
    throw new Error("Lorebook payload must be a JSON object");
  }
  const book = unwrapLorebookContainer(payload);
  const name = String(book.name ?? fallbackName ?? "").trim();
  const description = String(book.description ?? "").trim();
  const entries: LorebookEntry[] = [];
  let skippedDisabled = 0;
  let skippedEmpty = 0;

  for (const rawEntry of orderedRawEntries(book.entries)) {
    if (!isRecord(rawEntry)) continue;
    if (rawEntry.enabled === false || rawEntry.disable === true) {
      skippedDisabled += 1;
      continue;
    }
    const rawContent =
      typeof rawEntry.content === "string"
        ? rawEntry.content
        : typeof rawEntry.entry === "string"
          ? rawEntry.entry
          : "";
    const content = rawContent.trim();
    if (!content) {
      skippedEmpty += 1;
      continue;
    }
    const rawOrder = rawEntry.insertion_order ?? rawEntry.order;
    const insertionOrder = typeof rawOrder === "number" && Number.isFinite(rawOrder) ? Math.trunc(rawOrder) : 0;
    const rawUid = rawEntry.uid ?? rawEntry.id;
    entries.push({
      keys: normalizeKeyList(rawEntry.keys ?? rawEntry.key),
      secondaryKeys: normalizeKeyList(rawEntry.secondary_keys ?? rawEntry.keysecondary),
      content,
      comment: String(rawEntry.comment ?? "").trim(),
      name: String(rawEntry.name ?? "").trim(),
      constant: Boolean(rawEntry.constant),
      insertionOrder,
      uid: rawUid === undefined || rawUid === null ? "" : String(rawUid).trim(),
    });
  }

  return { name, description, entries, skippedDisabled, skippedEmpty };
}

export function extractLorebookFromPayload(payload: unknown, fallbackName = ""): ParsedLorebook | null {
  if (isLorebookPayload(payload)) {
    return parseLorebookPayload(payload, fallbackName);
  }
  if (!isRecord(payload)) return null;
  const dataNode = isRecord(payload.data) ? payload.data : null;
  const book = dataNode && dataNode.character_book != null ? dataNode.character_book : payload.character_book;
  if (!isRecord(book) || !isLorebookPayload(book)) {
    return null;
  }
  const cardName = String((dataNode ? dataNode.name : undefined) ?? payload.name ?? "").trim();
  const derivedName = cardName ? `${cardName} Lorebook` : fallbackName;
  return parseLorebookPayload(book, derivedName);
}

export function formatLorebookEntry(entry: LorebookEntry, charName = ""): string {
  const content = substituteCardMacros(entry.content, charName).trim();
  if (!content) return "";
  const allKeys: string[] = [];
  const seen = new Set<string>();
  for (const rawKey of [...entry.keys, ...entry.secondaryKeys]) {
    const substituted = substituteCardMacros(rawKey, charName).trim();
    if (!substituted) continue;
    const folded = substituted.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    allKeys.push(substituted);
  }
  const rawTitle = (entry.name || entry.comment).trim();
  const title = rawTitle ? substituteCardMacros(rawTitle, charName).trim() : "";
  const distinctTitle = title && !seen.has(title.toLowerCase()) ? title : "";
  if (distinctTitle && allKeys.length > 0) {
    return `[${distinctTitle}] (${allKeys.join(", ")})\n${content}`;
  }
  if (allKeys.length > 0) {
    return `[${allKeys.join(", ")}]\n${content}`;
  }
  if (distinctTitle) {
    return `[${distinctTitle}]\n${content}`;
  }
  return content;
}
