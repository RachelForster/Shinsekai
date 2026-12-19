import { useCallback, useMemo, useState } from "react";

import type { Character, ImThreadSummary } from "../../shared/platform/types";

export function useImOutfitState(activeThread: ImThreadSummary | null, characters: readonly Character[]) {
  const [outfitSelections, setOutfitSelections] = useState<Record<string, Record<string, string>>>({});

  const activeThreadCharacters = useMemo(() => {
    if (!activeThread) return [];
    const names = new Set(activeThread.characters.map((item) => item.toLowerCase()));
    return characters.filter((char) => names.has(char.name.toLowerCase()));
  }, [activeThread, characters]);

  const outfitCatalog = useMemo(() => {
    const entries: Record<string, { defaultGroup: string; groups: string[] }> = {};
    for (const char of activeThreadCharacters) {
      const groupSet = new Set<string>(char.sprite_groups ?? []);
      for (const sprite of char.sprites) {
        if (sprite.group) groupSet.add(sprite.group);
      }
      const groups = [...groupSet];
      if (groups.length > 1) {
        entries[char.name] = {
          defaultGroup: char.default_sprite_group || groups[0] || "",
          groups,
        };
      }
    }
    return entries;
  }, [activeThreadCharacters]);

  const hasSwitchableOutfits = Object.keys(outfitCatalog).length > 0;
  const currentOutfitSelections = activeThread ? (outfitSelections[activeThread.id] ?? {}) : {};

  const setCharacterOutfitGroup = useCallback(
    (characterName: string, group: string) => {
      if (!activeThread) return;
      setOutfitSelections((prev) => ({
        ...prev,
        [activeThread.id]: {
          ...(prev[activeThread.id] ?? {}),
          [characterName]: group,
        },
      }));
    },
    [activeThread],
  );

  return {
    hasSwitchableOutfits,
    outfitCatalog,
    outfitSelections: currentOutfitSelections,
    setCharacterOutfitGroup,
  };
}
