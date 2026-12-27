import { useId, useRef } from "react";

import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import type { Character } from "../../shared/platform/types";
import "./CharacterCast.css";

interface CharacterCastProps {
  characters: readonly Character[];
  disabled?: boolean;
  label: string;
  /** `byPointer` is false when the keyboard moves through the pictures, which must keep its place. */
  onPick: (name: string, byPointer: boolean) => void;
  selected: string;
  /** `row`: small round pictures side by side. `cards`: large pictures that wrap. */
  variant: "cards" | "row";
}

/** Everyone there is to talk to, by picture; one of them is picked. */
export function CharacterCast({ characters, disabled, label, onPick, selected, variant }: CharacterCastProps) {
  const { t } = useI18n();
  const groupName = useId();
  const byPointer = useRef(false);
  return (
    <div
      aria-label={label}
      className={`character-cast character-cast--${variant}`}
      onKeyDown={() => {
        byPointer.current = false;
      }}
      onPointerDown={() => {
        byPointer.current = true;
      }}
      role="radiogroup"
    >
      {characters.map((character) => {
        const name = formatCharacterDisplayName(character, t);
        return (
          <label className="character-cast__person" key={character.name} title={name}>
            <input
              checked={character.name === selected}
              className="visually-hidden"
              disabled={disabled}
              name={groupName}
              onChange={() => onPick(character.name, byPointer.current)}
              // The picked one does not change when it is clicked again, but it was chosen.
              onClick={() => {
                if (byPointer.current && character.name === selected) onPick(character.name, true);
              }}
              type="radio"
              value={character.name}
            />
            <Portrait
              active={false}
              alt=""
              ariaHidden
              className="character-cast__portrait"
              crop={resolveSpritePortraitCrop(character, 0)}
              loading="lazy"
              name={name}
              path={character.sprites[0]?.path}
              shape={variant === "row" ? "circle" : "fill"}
              size={variant === "row" ? 52 : undefined}
            />
            <span className="character-cast__name">{name}</span>
          </label>
        );
      })}
    </div>
  );
}
