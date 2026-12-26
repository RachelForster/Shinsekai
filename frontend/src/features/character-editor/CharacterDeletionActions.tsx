import { useEffect, useState } from "react";
import { LockKeyhole, LockKeyholeOpen, RotateCcw, Trash2 } from "lucide-react";

import { characterDeletionGuard } from "../../entities/character/repository";
import { useI18n } from "../../shared/i18n";
import { Button, IconButton } from "../../shared/ui";
import { notifyCharacterLockChanged, subscribeCharacterLockChanged } from "./characterLockSync";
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
  // null: not read yet. Deleting and restoring stay off until the lock is known to be open.
  const [locked, setLocked] = useState<boolean | null>(characterId ? null : false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!characterId) return;
    let alive = true;
    setFailed(false);
    void characterDeletionGuard(characterId, "status")
      .then((status) => {
        if (alive) setLocked(status.locked);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [characterId, retry]);

  useEffect(() => {
    if (!characterId) return;
    return subscribeCharacterLockChanged((changedId, nextLocked) => {
      if (changedId === characterId) {
        setLocked(nextLocked);
        setFailed(false);
      }
    });
  }, [characterId]);

  const toggle = async () => {
    if (!characterId || saving) return;
    if (locked === null) {
      setRetry((value) => value + 1);
      return;
    }
    setSaving(true);
    setFailed(false);
    try {
      const result = await characterDeletionGuard(characterId, locked ? "unlock" : "lock");
      setLocked(result.locked);
      setFailed(!result.ok);
      if (result.ok) {
        notifyCharacterLockChanged(characterId, result.locked);
      }
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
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
