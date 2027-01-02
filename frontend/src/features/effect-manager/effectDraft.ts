import type { Effect } from "../../entities/config/types";
import { baseName, numberedTags, tagContents } from "../../shared/assets/assetText";
import { TAG_PREFIX_AMBIENT, TAG_PREFIX_EFFECT, TAG_PREFIX_IMAGE } from "../../shared/constants";

export const EFFECT_RESOURCES_URL = "https://shinsekai.end0rph1n.icu/resources";

export function createEffect(): Effect {
  return {
    name: "",
    color: "#5b8def",
    prompt_text: "",
    audio_list: [],
    audio_tags: "",
    image_list: [],
    image_tags: "",
    image_audio_list: [],
    ambient_list: [],
    ambient_tags: "",
    ambient_audio_list: [],
    ambient_layers: [],
  };
}

/** Fills in the lists that older data and older backends leave out or send as null. */
export function normalizeEffect(effect: Effect): Effect {
  return {
    ...effect,
    audio_list: effect.audio_list ?? [],
    image_audio_list: effect.image_audio_list ?? [],
    image_list: effect.image_list ?? [],
    ambient_list: effect.ambient_list ?? [],
    ambient_tags: effect.ambient_tags ?? "",
    ambient_audio_list: effect.ambient_audio_list ?? [],
    ambient_layers: effect.ambient_layers ?? [],
  };
}

export function upsertCatalogEffect(current: Effect[], effect: Effect, originalName?: string): Effect[] {
  const targetNames = new Set([originalName, effect.name].filter(Boolean).map((item) => String(item).toLowerCase()));
  const next: Effect[] = [];
  let replaced = false;
  for (const item of current) {
    const matchedById = Boolean(effect.id && item.id && item.id === effect.id);
    if (matchedById || targetNames.has(item.name.toLowerCase())) {
      if (!replaced) {
        next.push(effect);
        replaced = true;
      }
      continue;
    }
    next.push(item);
  }
  if (!replaced) {
    next.push(effect);
  }
  return next;
}

export function buildCreateEffectPayload(draft: Effect): Effect {
  const { id: _omittedId, ...restDraft } = draft;
  return {
    ...restDraft,
    color: draft.color.trim() || "#5b8def",
    name: draft.name.trim(),
  };
}

/** A scheme that was just created, except for the fields that were edited after it was sent to be saved. */
export function mergeCreatedEffect(current: Effect, sent: Effect, saved: Effect): Effect {
  const draft = buildCreateEffectPayload(current);
  const edited = (Object.keys(sent) as (keyof Effect)[]).filter((field) => draft[field] !== sent[field]);
  return { ...structuredClone(saved), ...Object.fromEntries(edited.map((field) => [field, current[field]])) };
}

/** The tag blocks of a scheme, which have a row of text for each file. */
const tagBlocks = {
  ambient: { files: "ambient_list", prefix: TAG_PREFIX_AMBIENT, tags: "ambient_tags" },
  audio: { files: "audio_list", prefix: TAG_PREFIX_EFFECT, tags: "audio_tags" },
  image: { files: "image_list", prefix: TAG_PREFIX_IMAGE, tags: "image_tags" },
} as const;

/** The text of each file. By its name only, because a rename of the scheme moves the files to another folder. */
function rowsByFile(effect: Effect, block: (typeof tagBlocks)[keyof typeof tagBlocks]): Map<string, string> {
  const files = effect[block.files] ?? [];
  const texts = tagContents(effect[block.tags] ?? "", files.length, true);
  const rows = new Map<string, string>();
  files.forEach((file, index) => {
    let key = baseName(file);
    while (rows.has(key)) {
      key += "\n";
    }
    rows.set(key, texts[index]);
  });
  return rows;
}

/**
 * A tag block as a job returned it, except for the rows that were edited in the draft: those that are not as in each
 * scheme of `former`, which are what the draft and the list had when the job was sent. Rows are found by their file,
 * because a job can add and remove some.
 */
export function mergeEffectTags(
  name: keyof typeof tagBlocks,
  current: Effect,
  saved: Effect,
  former: Effect[],
): string {
  const block = tagBlocks[name];
  const draftRows = rowsByFile(current, block);
  const formerRows = former.map((effect) => rowsByFile(effect, block));
  let isEdited = false;
  const rows = [...rowsByFile(saved, block)].map(([file, returned]) => {
    const typed = draftRows.get(file);
    if (typed === undefined || typed === returned || formerRows.every((texts) => (texts.get(file) ?? "") === typed)) {
      return returned;
    }
    isEdited = true;
    return typed;
  });
  return isEdited ? numberedTags(block.prefix, rows) : (saved[block.tags] ?? "");
}

/** The draft with the files that a rename returned. If some have come or gone meanwhile, rows stay with their files. */
export function adoptEffectFiles(current: Effect, saved: Effect): Effect {
  const blank = { ...saved, ambient_tags: "", audio_tags: "", image_tags: "" };
  const hasSameAmbience = (current.ambient_list ?? []).length === (saved.ambient_list ?? []).length;
  const hasSameSounds = current.audio_list.length === saved.audio_list.length;
  const hasSameImages = current.image_list.length === saved.image_list.length;
  return {
    ...current,
    ambient_audio_list: saved.ambient_audio_list ?? [],
    ambient_layers: saved.ambient_layers ?? [],
    ambient_list: saved.ambient_list ?? [],
    ambient_tags: hasSameAmbience ? current.ambient_tags : mergeEffectTags("ambient", current, blank, [blank]),
    audio_list: saved.audio_list,
    audio_tags: hasSameSounds ? current.audio_tags : mergeEffectTags("audio", current, blank, [blank]),
    image_audio_list: saved.image_audio_list,
    image_list: saved.image_list,
    image_tags: hasSameImages ? current.image_tags : mergeEffectTags("image", current, blank, [blank]),
  };
}

export function effectKey(effect: Pick<Effect, "id" | "name">): string {
  return effect.id || `name:${effect.name}`;
}

/** What is typed in a scheme; the prompts of the ambience are part of it, although they are saved with a button. */
export function effectText(
  effect: Effect,
): Pick<Effect, "ambient_tags" | "audio_tags" | "color" | "image_tags" | "prompt_text"> {
  return {
    ambient_tags: effect.ambient_tags ?? "",
    audio_tags: effect.audio_tags ?? "",
    color: (effect.color ?? "").trim() || "#5b8def",
    image_tags: effect.image_tags ?? "",
    prompt_text: effect.prompt_text ?? "",
  };
}

export function serializeEffectNonIdentity(
  effect: Pick<Effect, "audio_tags" | "color" | "image_tags" | "prompt_text">,
): string {
  return JSON.stringify({
    audio_tags: effect.audio_tags ?? "",
    color: (effect.color ?? "").trim() || "#5b8def",
    image_tags: effect.image_tags ?? "",
    prompt_text: effect.prompt_text ?? "",
  });
}
