import { LockKeyhole, LockKeyholeOpen, RotateCcw, Trash2 } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui";
import { useCharacterDeletionLock } from "./useCharacterDeletionLock";
import "./CharacterDeletionActions.css";

interface Props {
  characterId?: string | null;
  persona: boolean;
  busy: boolean;
  onDelete: () => void;
  onReset: () => void;
}

export function CharacterDeletionActions({ characterId, persona, busy, onDelete, onReset }: Props) {
  const { t } = useI18n();
  const { failed, locked, saving, toggle } = useCharacterDeletionLock(characterId);
  const LockIcon = locked ? LockKeyhole : LockKeyholeOpen;
  const lockLabel = failed ? "character.lock.failed" : locked ? "character.lock.unlock" : "character.lock.lock";
  const lockClass = ["character-lock-toggle", locked ? "is-locked" : "", failed ? "is-failed" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="character-persona-actions">
      {persona && (
        <Button
          disabled={busy || locked !== false}
          icon={<RotateCcw aria-hidden className="button__icon" />}
          onClick={onReset}
        >
          {t("character.selfPersona.reset")}
        </Button>
      )}
      {characterId && (
        <IconButton
          aria-pressed={locked === true}
          className={lockClass}
          disabled={busy || saving || (locked === null && !failed)}
          label={t(lockLabel)}
          onClick={() => void toggle()}
        >
          <LockIcon aria-hidden className="icon-button__icon" />
        </IconButton>
      )}
      {characterId !== null && (characterId || !persona) && (
        <Button
          icon={<Trash2 aria-hidden className="button__icon" />}
          disabled={busy || locked !== false || saving}
          onClick={onDelete}
          variant="danger"
        >
          {t("common.delete")}
        </Button>
      )}
    </div>
  );
}
