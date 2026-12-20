import {
  findSelfPersona,
  SELF_PERSONA_ID,
  SELF_PERSONA_NAME,
  SELF_PERSONA_SPRITE_PREFIX,
} from "../../playerCharacterOptions";
import type { Character } from "./characterTypes";

export function buildDefaultSelfPersona(): Character {
  return {
    id: SELF_PERSONA_ID,
    name: SELF_PERSONA_NAME,
    color: "#94A3B8",
    sprite_prefix: SELF_PERSONA_SPRITE_PREFIX,
    is_builtin: true,
    pinned: true,
    undeletable: true,
    character_setting: "",
    emotion_tags: "",
    sprites: [],
    sprite_scale: 1,
    avatar_type: "static",
    avatars: {},
    speech_speed: 1,
    speech_volume: 1,
    pronunciation_map: {},
  };
}

/**
 * Puts the built-in persona back to its preset inside `characters`.
 * A changed name goes through `save` first, so everything that refers to it follows.
 */
export async function resetSelfPersonaRecord(
  characters: Character[],
  save: (character: Character, originalName: string) => Promise<Character>,
): Promise<Character> {
  const existing = findSelfPersona(characters);
  const preset = buildDefaultSelfPersona();
  if (!existing) {
    characters.unshift(preset);
    return preset;
  }
  if (existing.name !== preset.name) {
    await save({ ...structuredClone(existing), display_name: "", name: preset.name }, existing.name);
  }
  characters[characters.findIndex((item) => item === findSelfPersona(characters))] = preset;
  return preset;
}
