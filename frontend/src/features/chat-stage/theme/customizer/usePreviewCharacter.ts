import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { charactersQueryKey, listCharacters } from "../../../../entities/character/repository";
import { fileUrl } from "../../../../entities/files/repository";
import type { CharacterOutfitCatalogEntry, CharacterOutfitState, ChatCommand } from "../../../../shared/platform/types";
import { checkPreviewCharacter, type PreviewCharacterCheck } from "./previewCharacter";

export interface PreviewCharacterState {
  /** The check of the chosen character; null while the built-in one is in use by choice. */
  check: PreviewCharacterCheck | null;
  characterNames: { label: string; name: string }[];
  onCommand: (command: ChatCommand) => void;
  outfit: string;
  outfitCatalog: Record<string, CharacterOutfitCatalogEntry>;
  outfits: Record<string, CharacterOutfitState>;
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
const PREVIEW_STAND_IN_NAME = "Preview";
/** Shown as a second outfit when the previewed character has only one; picking it changes nothing. */
const PREVIEW_STAND_IN_OUTFIT = "preview";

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
  const activeGroup = outfit || check?.groups[0] || "";

  const select = useCallback((name: string | null) => {
    setSelected(name);
    setOutfit("");
    setFailed(null);
  }, []);
  const onCommand = useCallback((command: ChatCommand) => {
    const payload = command.payload as { group?: string } | undefined;
    if (command.type === "set-character-outfit" && payload?.group && payload.group !== PREVIEW_STAND_IN_OUTFIT) {
      setOutfit(payload.group);
    }
  }, []);

  const previewName = usable ? check.name : PREVIEW_STAND_IN_NAME;
  const realGroups = usable ? check.groups : [];
  const previewGroups = realGroups.length > 1 ? realGroups : [realGroups[0] || "default", PREVIEW_STAND_IN_OUTFIT];

  return {
    characterNames: characters.map((item) => ({ label: item.display_name || item.name, name: item.name })),
    check,
    onCommand,
    outfit: activeGroup,
    // The toolbar shows its outfit button only for a character with outfits to switch between. A
    // character with a single outfit (or the built-in one) gets a stand-in second entry, so the
    // preview always carries the same buttons as a live chat with outfits.
    outfitCatalog: {
      [previewName]: {
        defaultGroup: previewGroups[0],
        fallbackToDefaultGroup: true,
        groups: previewGroups,
      },
    },
    outfits: {
      [previewName]: { activeGroup: activeGroup || previewGroups[0], characterName: previewName, locked: false },
    },
    reportLoadFailure: () => setFailed(`${selected}/${outfit}`),
    select,
    selected,
    setOutfit,
    speakerName: usable ? check.name : null,
    spriteUrl: path ? fileUrl(path) : null,
  };
}
