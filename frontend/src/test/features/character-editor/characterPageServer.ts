import type { Character } from "../../../entities/config/types";
import { createCharacter } from "../../../features/character-editor/characterEditorUtils";

/** A request that waits until the test answers it. */
export interface PendingReply<T> {
  promise: Promise<T>;
  reject: (error: Error) => void;
  resolve: (value: T) => void;
}

export function pendingReply<T>(): PendingReply<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

export function characterRow(name: string, changes: Partial<Character> = {}): Character {
  const folder = name.toLowerCase();
  return {
    ...createCharacter(),
    character_setting: `About ${name}.`,
    emotion_tags: `Sprite 1: ${folder} happy\nSprite 2: ${folder} sad\n`,
    id: `id-${folder}`,
    name,
    sprite_prefix: folder,
    sprites: [{ path: `data/sprite/${folder}/1.png` }, { path: `data/sprite/${folder}/2.png` }],
    ...changes,
  };
}

/** Holds the characters like the server does, and answers with copies of them. */
export function createCharacterServer(...rows: Character[]) {
  let stored = structuredClone(rows);
  const find = (name: string) => {
    const row = stored.find((item) => item.name === name);
    if (!row) {
      throw new Error(`No character named ${name}`);
    }
    return row;
  };
  return {
    /** Changes a character without the page having asked for it. */
    change(name: string, changes: Partial<Character>): Character {
      Object.assign(find(name), structuredClone(changes));
      return structuredClone(find(name));
    },
    list: (): Character[] => structuredClone(stored),
    /** Deletes a character. A save that arrives after that makes a new one of it, as it does on the server. */
    remove(name: string, id?: string) {
      const row = find(name);
      if (id && row.id !== id) {
        throw new Error(`No character named ${name}`);
      }
      stored = stored.filter((item) => item !== row);
    },
    row: (name: string): Character => structuredClone(find(name)),
    save(character: Character, originalName?: string): Character {
      const saved = { ...structuredClone(character), id: character.id ?? `id-${character.name.toLowerCase()}` };
      const known = stored.some((item) => item.id === saved.id || item.name === (originalName ?? saved.name));
      stored = known
        ? stored.map((item) => (item.id === saved.id || item.name === (originalName ?? saved.name) ? saved : item))
        : [...stored, saved];
      return structuredClone(saved);
    },
  };
}

export type CharacterServer = ReturnType<typeof createCharacterServer>;
