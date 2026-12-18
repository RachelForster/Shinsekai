import type { Character } from "../../../../entities/config/types";
import { isVideoMedia } from "../../../../shared/assets/visualMedia";
import { defaultPortraitCrop, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import type { PortraitCrop } from "../../../../shared/platform/types";

/** Why a character cannot stand in the preview; null when it can. */
export type PreviewCharacterProblem = "missing" | "no-sprites" | "load-failed" | null;

/** The result of checking whether a character can be shown in the preview. */
export interface PreviewCharacterCheck {
  /** Outfit groups that have at least one still picture, the default first. */
  groups: string[];
  name: string;
  /** Saved portrait crop for the sprite shown for a group, falling back to character / default crop. */
  portraitCrop: (group?: string) => PortraitCrop;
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
    return {
      groups: [],
      name,
      portraitCrop: () => defaultPortraitCrop,
      problem: "missing",
      spriteCount: 0,
      spritePath: () => null,
    };
  }
  const stills: Array<{ group: string; index: number; path: string }> = [];
  (character.sprites ?? []).forEach((sprite, index) => {
    if (sprite.path && !isVideoMedia(sprite.path)) {
      stills.push({ group: sprite.group ?? DEFAULT_GROUP, index, path: sprite.path });
    }
  });
  const byGroup = new Map<string, { index: number; path: string }>();
  for (const sprite of stills) {
    if (!byGroup.has(sprite.group)) {
      byGroup.set(sprite.group, { index: sprite.index, path: sprite.path });
    }
  }
  const preferred = character.default_sprite_group ?? DEFAULT_GROUP;
  const groups = [...byGroup.keys()]
    .filter((group) => group !== DEFAULT_GROUP)
    .sort((a, b) => Number(b === preferred) - Number(a === preferred));
  const resolveEntry = (group?: string) =>
    byGroup.get(group ?? preferred) ??
    byGroup.get(preferred) ??
    (stills[0] ? { index: stills[0].index, path: stills[0].path } : null);
  return {
    groups,
    name: character.name,
    portraitCrop: (group) => {
      const entry = resolveEntry(group);
      return entry ? resolveSpritePortraitCrop(character, entry.index) : defaultPortraitCrop;
    },
    problem: stills.length > 0 ? null : "no-sprites",
    spriteCount: stills.length,
    spritePath: (group) => resolveEntry(group)?.path ?? null,
  };
}
