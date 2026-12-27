import type { Character, Sprite } from "../../entities/config/types";
import { numberedTags, tagContents } from "../../shared/assets/assetText";
import { TAG_PREFIX_SPRITE } from "../../shared/constants";
import { pronunciationMapToText } from "./characterEditorUtils";

function identical(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

/** Equal as far as saving goes: the space around a text and an empty field make no difference. */
function sameValue(left: unknown, right: unknown): boolean {
  const plain = (value: unknown) => (typeof value === "string" ? value.trim() : (value ?? ""));
  return identical(plain(left), plain(right));
}

/**
 * Takes over every field that is new in `saved` and that the user has not changed since `base`.
 * `sent` is a save on its way: a field that it changes counts as changed, also when the user has put it back.
 */
function mergeFields<T extends object>(draft: T, base: T, saved: T, sent?: Partial<T>): T {
  const next = { ...draft };
  for (const field of Object.keys({ ...base, ...saved }) as (keyof T)[]) {
    if (identical(saved[field], base[field]) || !sameValue(draft[field], base[field])) {
      continue;
    }
    if (sent && field in sent && !sameValue(sent[field], base[field])) {
      continue;
    }
    next[field] = saved[field];
  }
  return next;
}

/** One key per sprite; two sprites of the same file are told apart by their order. */
function spriteKeys(sprites: Sprite[]): string[] {
  const seen = new Map<string, number>();
  return sprites.map((sprite) => {
    const count = seen.get(sprite.path) ?? 0;
    seen.set(sprite.path, count + 1);
    return `${count}:${sprite.path}`;
  });
}

/**
 * Pairs each saved sprite with what `draft` and `base` have for it. When every file has a new path, as after a change
 * of the sprite prefix, the order tells which is which; the draft may have taken the new paths already.
 */
function matchSprites<T>(saved: Sprite[], draft: Map<string, T>, base: Map<string, T>): { before?: T; own?: T }[] {
  const keys = spriteKeys(saved);
  const formerKeys = [...base.keys()];
  const moved = keys.length === formerKeys.length && !keys.some((key) => base.has(key));
  return keys.map((key, index) => {
    const formerKey = moved ? formerKeys[index] : key;
    return { before: base.get(formerKey), own: draft.get(key) ?? draft.get(formerKey) };
  });
}

function mergeSpriteEdits(draft: Sprite[], base: Sprite[], saved: Sprite[]): Sprite[] {
  if (identical(saved, base)) {
    return draft;
  }
  if (identical(draft, base)) {
    return saved;
  }
  const bySpriteKey = (sprites: Sprite[]) => {
    const keys = spriteKeys(sprites);
    return new Map(sprites.map((sprite, index) => [keys[index], sprite]));
  };
  const matches = matchSprites(saved, bySpriteKey(draft), bySpriteKey(base));
  return saved.map((sprite, index) => {
    const { before, own } = matches[index];
    if (!own) {
      return sprite;
    }
    return before ? mergeFields(own, before, sprite) : { ...sprite, ...own };
  });
}

/** The tag block has one numbered row per sprite, so the rows move along with their sprites. */
function mergeEmotionTags(draft: Character, base: Character, saved: Character, sent?: Partial<Character>): string {
  const ownTags = draft.emotion_tags ?? "";
  const baseTags = base.emotion_tags ?? "";
  const savedTags = saved.emotion_tags ?? "";
  const sentTags = sent?.emotion_tags ?? baseTags;
  if (ownTags === savedTags || (savedTags === baseTags && identical(saved.sprites, base.sprites))) {
    return ownTags;
  }
  if (sameValue(ownTags, baseTags) && sameValue(sentTags, baseTags)) {
    return savedTags;
  }
  if (ownTags.split(/\r?\n/).filter(Boolean).length > draft.sprites.length) {
    return ownTags;
  }
  const rows = (tags: string, sprites: Sprite[]) => {
    const contents = tagContents(tags, sprites.length);
    return new Map(spriteKeys(sprites).map((key, index) => [key, contents[index]]));
  };
  const own = rows(ownTags, draft.sprites);
  const before = rows(baseTags, base.sprites);
  const typedRows = matchSprites(saved.sprites, own, before);
  const sentRows = matchSprites(saved.sprites, rows(sentTags, base.sprites), before);
  return numberedTags(
    TAG_PREFIX_SPRITE,
    tagContents(savedTags, saved.sprites.length).map((tag, index) => {
      const typed = typedRows[index];
      const isTyped = typed.own !== typed.before || sentRows[index].own !== typed.before;
      return typed.own !== undefined && isTyped ? typed.own : tag;
    }),
  );
}

/**
 * Brings what the server holds now into a draft that was last in line with `base`. What the user has changed since
 * then stays as it is; everything else follows the server. Doing it a second time changes nothing.
 */
export function mergeSavedCharacter(
  draft: Character,
  base: Character,
  saved: Character,
  sent?: Partial<Character>,
): Character {
  const merged = {
    ...mergeFields(draft, base, saved, sent),
    emotion_tags: mergeEmotionTags(draft, base, saved, sent),
    sprites: mergeSpriteEdits(draft.sprites, base.sprites, saved.sprites),
  };
  return identical(merged, draft) ? draft : merged;
}

function pronunciationRows(text: string): string[] {
  return text
    .split("\n")
    .map((line) => {
      const index = line.indexOf("=");
      return index < 0 ? line.trim() : `${line.slice(0, index).trim()}=${line.slice(index + 1).trim()}`;
    })
    .filter(Boolean)
    .sort();
}

/** The same for the pronunciation text, which the page edits instead of the draft's own map. */
export function mergePronunciationText(
  text: string,
  base: Character,
  saved: Character,
  sent?: Partial<Character>,
): string {
  const rowsOf = (character: Partial<Character>) =>
    pronunciationRows(pronunciationMapToText(character.pronunciation_map ?? {}));
  const before = rowsOf(base);
  const unchanged =
    identical(rowsOf(saved), before) ||
    !identical(pronunciationRows(text), before) ||
    (sent?.pronunciation_map !== undefined && !identical(rowsOf(sent), before));
  return unchanged ? text : pronunciationMapToText(saved.pronunciation_map);
}
