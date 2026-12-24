import { getCharacterDisplayName } from "../../shared/playerCharacterOptions";
import type { Character } from "../../shared/platform/types";

export const SMART_SPRITE_RECOMMENDATION_THRESHOLD = 30;

export interface HighSpriteCountCharacter {
  displayName: string;
  name: string;
  spriteCount: number;
}

export function getCharacterActiveSpriteCount(
  character: Partial<Pick<Character, "avatar_type" | "avatars" | "sprites">>,
): number {
  const avatarType =
    String(character.avatar_type || "static")
      .trim()
      .toLowerCase() || "static";
  if (avatarType === "static") {
    return Array.isArray(character.sprites) ? character.sprites.length : 0;
  }
  const avatarBank = character.avatars?.[avatarType];
  return Array.isArray(avatarBank?.sprites) ? avatarBank.sprites.length : 0;
}

export function findHighSpriteCountCharacters(
  selectedCharacters: readonly string[],
  characters: readonly Character[],
  threshold = SMART_SPRITE_RECOMMENDATION_THRESHOLD,
): HighSpriteCountCharacter[] {
  const characterByName = new Map(characters.map((character) => [character.name, character]));
  const seen = new Set<string>();
  const matches: HighSpriteCountCharacter[] = [];

  for (const name of selectedCharacters) {
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    const character = characterByName.get(name);
    if (!character) {
      continue;
    }
    const spriteCount = getCharacterActiveSpriteCount(character);
    if (spriteCount > threshold) {
      matches.push({
        displayName: getCharacterDisplayName(character),
        name: character.name,
        spriteCount,
      });
    }
  }

  return matches;
}
