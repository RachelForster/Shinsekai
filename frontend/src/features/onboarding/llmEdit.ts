import type { ApiConfig } from "../../entities/config/types";
import { llmConfigKey } from "./onboardingUtils";

type LlmRecord = "llm_api_key" | "llm_base_urls" | "llm_model";

/** Only what was typed. Everything else stays as it is stored, also when that changes in the meantime. */
export interface LlmEdit extends Record<LlmRecord, Record<string, string>> {
  /** The service in the form, with its address. Null as long as the form shows the stored one as it is. */
  active: Pick<ApiConfig, "llm_base_url" | "llm_provider"> | null;
  /** Somebody else has stored another connection since. It is shown, but not saved before it is touched again. */
  isOvertaken?: boolean;
}

/** The entries whose value is another one in `known`. */
function entriesUnlike(record: Record<string, string> | undefined, known: Record<string, string> | undefined) {
  return Object.fromEntries(Object.entries(record ?? {}).filter(([key, value]) => value !== (known?.[key] ?? "")));
}

function mapValues(record: Record<string, string> | undefined, change: (value: string) => string) {
  return Object.fromEntries(Object.entries(record ?? {}).map(([key, value]) => [key, change(value)]));
}

/** The stored connection with what was typed on top of it. */
export function withLlmEdit(stored: ApiConfig, edit: LlmEdit | null): ApiConfig {
  if (!edit) {
    return stored;
  }
  const provider = edit.active?.llm_provider.trim() || stored.llm_provider;
  const baseUrl = edit.active ? edit.active.llm_base_url : stored.llm_base_url;
  return {
    ...stored,
    llm_api_key: { ...stored.llm_api_key, ...edit.llm_api_key },
    llm_base_url: baseUrl,
    llm_base_urls: {
      ...stored.llm_base_urls,
      ...edit.llm_base_urls,
      ...(provider && baseUrl ? { [provider]: baseUrl } : undefined),
    },
    llm_model: { ...stored.llm_model, ...edit.llm_model },
    llm_provider: provider,
  };
}

/** The edit once `shown`, the stored connection with the edit so far on top of it, has been changed to `next`. */
export function typedLlmEdit(edit: LlmEdit | null, shown: ApiConfig, next: ApiConfig): LlmEdit {
  return {
    active: { llm_base_url: (next.llm_base_url ?? "").trim(), llm_provider: next.llm_provider },
    llm_api_key: { ...edit?.llm_api_key, ...entriesUnlike(next.llm_api_key, shown.llm_api_key) },
    llm_base_urls: {
      ...edit?.llm_base_urls,
      ...entriesUnlike(
        mapValues(next.llm_base_urls, (url) => url.trim()),
        shown.llm_base_urls,
      ),
    },
    llm_model: { ...edit?.llm_model, ...entriesUnlike(next.llm_model, shown.llm_model) },
  };
}

function mapRecords(
  edit: LlmEdit,
  change: (record: Record<string, string>, field: LlmRecord) => Record<string, string>,
) {
  return {
    llm_api_key: change(edit.llm_api_key, "llm_api_key"),
    llm_base_urls: change(edit.llm_base_urls, "llm_base_urls"),
    llm_model: change(edit.llm_model, "llm_model"),
  };
}

/** What of the edit is not stored yet. Null when that is nothing: the form shows what is stored again. */
export function unstoredLlmEdit(edit: LlmEdit | null, stored: ApiConfig): LlmEdit | null {
  if (!edit) {
    return null;
  }
  const left = mapRecords(edit, (record, field) => entriesUnlike(record, stored[field]));
  const services = Object.values(left).flatMap((record) => Object.keys(record));
  // A space at the end of the model is no news, but the user may be about to type on.
  const isOpen = hasNews(edit, stored) || services.includes(edit.active?.llm_provider ?? "");
  return isOpen || services.length ? { ...edit, ...left, active: isOpen ? edit.active : null } : null;
}

/** Whether the form would save something. */
function hasNews(edit: LlmEdit, stored: ApiConfig): boolean {
  return llmConfigKey(withLlmEdit(stored, edit)) !== llmConfigKey(stored);
}

/**
 * The edit after somebody else has changed the stored connections from `before` to `stored`. What they have stored is
 * newer than what was typed for it, and a form without anything new in it follows them to their service.
 */
export function overtakenLlmEdit(edit: LlmEdit | null, before: ApiConfig, stored: ApiConfig): LlmEdit | null {
  if (!edit) {
    return null;
  }
  const isUnchanged = (field: LlmRecord, provider: string) =>
    (stored[field]?.[provider] ?? "") === (before[field]?.[provider] ?? "");
  const active = edit.active && hasNews(edit, before) ? edit.active : null;
  const followed = active ? [] : [stored.llm_provider, edit.active?.llm_provider];
  const kept = mapRecords(edit, (record, field) =>
    Object.fromEntries(
      Object.entries(record).filter(([provider]) => !followed.includes(provider) && isUnchanged(field, provider)),
    ),
  );
  const isNewAddress = active && !isUnchanged("llm_base_urls", active.llm_provider);
  return unstoredLlmEdit(
    {
      ...kept,
      active: isNewAddress ? { ...active, llm_base_url: stored.llm_base_urls[active.llm_provider] ?? "" } : active,
      isOvertaken: true,
    },
    stored,
  );
}

/** The edit as it is saved: a space at the end of the model is only there while it is typed. */
export function savedLlmEdit(edit: LlmEdit | null): LlmEdit | null {
  return edit && { ...edit, llm_model: mapValues(edit.llm_model, (model) => model.trim()) };
}
