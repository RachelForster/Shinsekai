import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { charactersQueryKey, listCharacters } from "../../../../entities/character/repository";
import { fileUrl } from "../../../../entities/files/repository";
import type {
  CharacterOutfitCatalogEntry,
  CharacterOutfitState,
  ChatCommand,
  PortraitCrop,
} from "../../../../shared/platform/types";
import { checkPreviewCharacter, type PreviewCharacterCheck } from "./previewCharacter";

export interface PreviewCharacterState {
  /** The check of the chosen character; null while the built-in one is in use by choice. */
  check: PreviewCharacterCheck | null;
  characterNames: { label: string; name: string }[];
  onCommand: (command: ChatCommand) => void;
  outfit: string;
  outfitCatalog: Record<string, CharacterOutfitCatalogEntry>;
  outfits: Record<string, CharacterOutfitState>;
  /** Saved portrait crop for the chosen character's current sprite, or null for the built-in character. */
  portraitCrop: PortraitCrop | null;
  reportLoadFailure: () => void;
  select: (name: string | null) => void;
  selected: string | null;
  setOutfit: (group: string) => void;
  /** Name for the name tag, or null to keep the preview's own. */
  speakerName: string | null;
  /** Picture to show, or null to fall back to the built-in character. */
  spriteUrl: string | null;
}

/** The user's own character in the preview, checked first, with the built-in one as the fallback. */
export function usePreviewCharacter(): PreviewCharacterState {
  const query = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey, retry: false });
  const characters = useMemo(() => (Array.isArray(query.data) ? query.data : []), [query.data]);
  const [selected, setSelected] = useState<string | null>(null);
  const [outfit, setOutfit] = useState("");
  const [failed, setFailed] = useState<string | null>(null);

  const check = useMemo(() => {
    if (selected === null) {
      return null;
    }
    const result = checkPreviewCharacter(
      characters.find((item) => item.name === selected),
      selected,
    );
    return failed === `${selected}/${outfit}` && !result.problem
      ? { ...result, problem: "load-failed" as const }
      : result;
  }, [characters, failed, outfit, selected]);

  const usable = check !== null && check.problem === null;
  const path = usable ? check.spritePath(outfit || undefined) : null;
  const portraitCrop = usable ? check.portraitCrop(outfit || undefined) : null;
  const activeGroup = outfit || check?.groups[0] || "";

  const select = useCallback((name: string | null) => {
    setSelected(name);
    setOutfit("");
    setFailed(null);
  }, []);
  const onCommand = useCallback((command: ChatCommand) => {
    const payload = command.payload as { group?: string } | undefined;
    if (command.type === "set-character-outfit" && payload?.group) {
      setOutfit(payload.group);
    }
  }, []);

  return {
    characterNames: characters.map((item) => ({ label: item.name, name: item.name })),
    check,
    onCommand,
    outfit: activeGroup,
    outfitCatalog:
      usable && check.groups.length > 1
        ? { [check.name]: { defaultGroup: check.groups[0], fallbackToDefaultGroup: true, groups: check.groups } }
        : {},
    outfits: usable ? { [check.name]: { activeGroup, characterName: check.name, locked: false } } : {},
    portraitCrop,
    reportLoadFailure: () => setFailed(`${selected}/${outfit}`),
    select,
    selected,
    setOutfit,
    speakerName: usable ? check.name : null,
    spriteUrl: path ? fileUrl(path) : null,
  };
}
