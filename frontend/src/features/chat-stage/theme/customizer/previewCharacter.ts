import type { Character } from "../../../../entities/config/types";
import { isVideoMedia } from "../../../../shared/assets/visualMedia";

/** Why a character cannot stand in the preview; null when it can. */
export type PreviewCharacterProblem = "missing" | "no-sprites" | "load-failed" | null;

/** The result of checking whether a character can be shown in the preview. */
export interface PreviewCharacterCheck {
  /** Outfit groups that have at least one still picture, the default first. */
  groups: string[];
  name: string;
  problem: PreviewCharacterProblem;
  /** Still pictures usable in the preview. */
  spriteCount: number;
  /** Path of the picture to show for a group; the first usable one when the group is unknown. */
  spritePath: (group?: string) => string | null;
}

const DEFAULT_GROUP = "";

/**
 * Checks a character before the preview uses it: it needs at least one still picture. Anything
 * that fails the check leaves the preview on its built-in character.
 */
export function checkPreviewCharacter(character: Character | undefined, name: string): PreviewCharacterCheck {
  if (!character) {
    return { groups: [], name, problem: "missing", spriteCount: 0, spritePath: () => null };
  }
  const stills = (character.sprites ?? []).filter((sprite) => sprite.path && !isVideoMedia(sprite.path));
  const byGroup = new Map<string, string>();
  for (const sprite of stills) {
    const group = sprite.group ?? DEFAULT_GROUP;
    if (!byGroup.has(group)) {
      byGroup.set(group, sprite.path);
    }
  }
  const preferred = character.default_sprite_group ?? DEFAULT_GROUP;
  const groups = [...byGroup.keys()]
    .filter((group) => group !== DEFAULT_GROUP)
    .sort((a, b) => Number(b === preferred) - Number(a === preferred));
  return {
    groups,
    name: character.display_name || character.name,
    problem: stills.length > 0 ? null : "no-sprites",
    spriteCount: stills.length,
    spritePath: (group) => byGroup.get(group ?? preferred) ?? byGroup.get(preferred) ?? stills[0]?.path ?? null,
  };
}
