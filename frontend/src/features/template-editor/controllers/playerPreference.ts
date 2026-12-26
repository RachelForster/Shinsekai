import { useEffect, useRef } from "react";

import type { Character } from "../../../entities/config/types";
import { isSelfPersonaCharacter } from "../../../shared/playerCharacterOptions";

const KEY = "shinsekai.new-chat.player";

export function rememberPlayer(characters: Character[], name: string) {
  const selected = characters.find((c) => c.name === name);
  if (name && !selected) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(selected ? { id: selected.id, name } : null));
  } catch {
    // The current conversation still works with browser storage disabled.
  }
}

/** The player of the last new chat: `undefined` when none was recorded, "" when it was nobody. */
export function previousPlayer(characters: Character[]): string | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return undefined;
    const saved = JSON.parse(raw);
    if (saved === null) return "";
    return characters.find((c) => (saved.id ? saved.id === c.id : saved.name === c.name))?.name ?? "";
  } catch {
    return undefined;
  }
}

// Apply once, after the catalog and the new-chat defaults have both arrived.
// A subsequent template selection or a resumed conversation owns its own player.
export function useInitialPlayer(options: {
  ready: boolean;
  enabled: boolean;
  characters: Character[];
  player: string;
  selected: string[];
  setPlayer: (name: string) => void;
  setSelected: (names: string[]) => void;
  setSpeech: (enabled: boolean) => void;
}) {
  const applied = useRef(false);
  useEffect(() => {
    const { ready, enabled, characters, player, selected, setPlayer, setSelected, setSpeech } = options;
    if (!ready || applied.current || !characters.length) return;
    applied.current = true;
    if (!enabled) return;
    const previous = previousPlayer(characters);
    if (previous === undefined || (previous === player && (!player || selected.includes(player)))) return;
    const clearSelf =
      player && previous !== player && isSelfPersonaCharacter(characters.find((c) => c.name === player));
    const cast = clearSelf ? selected.filter((name) => name !== player) : selected;
    if (cast !== selected || (previous && !cast.includes(previous))) {
      setSelected(previous && !cast.includes(previous) ? [...cast, previous] : cast);
    }
    setPlayer(previous);
    setSpeech(false);
  }, [options]);
}
