import { useCallback, useEffect, useState } from "react";
import { LockKeyhole, LockKeyholeOpen, RotateCcw, Trash2 } from "lucide-react";

import { characterDeletionGuard } from "../../entities/character/repository";
import { useI18n } from "../../shared/i18n";
import { Button, Dialog, TextInput } from "../../shared/ui";
import "./CharacterDeletionActions.css";

interface Props {
  characterId?: string | null;
  name: string;
  persona: boolean;
  busy: boolean;
  onDelete: () => void;
  onReset: () => void;
}

export function CharacterDeletionActions({ characterId, name, persona, busy, onDelete, onReset }: Props) {
  const { t } = useI18n();
  const [locked, setLocked] = useState<boolean | null>(characterId ? null : false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [retry, setRetry] = useState(0);
  const close = useCallback(() => {
    setOpen(false);
    setPassword("");
    setConfirm("");
    setError("");
  }, []);
  useEffect(() => {
    if (!characterId) return;
    let alive = true;
    setError("");
    void characterDeletionGuard(characterId, "status")
      .then((status) => {
        if (alive) setLocked(status.locked);
      })
      .catch(() => {
        if (alive) setError(t("character.lock.failed"));
      });
    return () => {
      alive = false;
    };
  }, [characterId, retry, t]);

  const buttonLabel = locked ? t("character.lock.unlock") : t("character.lock.lock");
  const submit = async () => {
    if (!characterId || saving || locked === null || !password.trim()) return;
    if (!locked && password !== confirm) {
      setError(t("character.lock.mismatch"));
      return;
    }
    setSaving(true);
    try {
      const result = await characterDeletionGuard(characterId, locked ? "unlock" : "lock", password);
      setLocked(result.locked);
      if (result.ok) {
        close();
        return;
      }
      setPassword("");
      setConfirm("");
      setError(t(locked && result.locked ? "character.lock.wrong" : "character.lock.changed"));
    } catch {
      setError(t("character.lock.failed"));
    } finally {
      setSaving(false);
    }
  };
  const Icon = locked ? LockKeyholeOpen : LockKeyhole;
  return (
    <div className="character-persona-actions">
      {persona && (
        <>
          <span className="character-builtin-badge">{t("character.selfPersona.badge")}</span>
          <Button
            disabled={busy || locked !== false}
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={onReset}
          >
            {t("character.selfPersona.reset")}
          </Button>
        </>
      )}
      {characterId && locked === null && error && <Button onClick={() => setRetry((v) => v + 1)}>{error}</Button>}
      {characterId && locked !== null && (
        <Button
          disabled={busy || saving}
          icon={<Icon aria-hidden className="button__icon" />}
          onClick={() => {
            setError("");
            setOpen(true);
          }}
        >
          {buttonLabel}
        </Button>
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
      {open && (
        <Dialog
          open
          title={buttonLabel}
          closeLabel={t("common.close")}
          onClose={() => {
            if (!saving) close();
          }}
          footer={
            <>
              <Button disabled={saving} onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                loading={saving}
                disabled={!password.trim() || (!locked && !confirm)}
                onClick={() => void submit()}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <form
            className="character-deletion-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <strong>{name}</strong>
            <p>{t(locked ? "character.lock.unlockHint" : "character.lock.hint")}</p>
            <label>
              {t("character.lock.password")}
              <TextInput
                autoFocus
                type="password"
                autoComplete="off"
                value={password}
                maxLength={128}
                disabled={saving}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {!locked && (
              <label>
                {t("character.lock.confirm")}
                <TextInput
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  maxLength={128}
                  disabled={saving}
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </label>
            )}
            {error && <span role="alert">{error}</span>}
            <button type="submit" hidden />
          </form>
        </Dialog>
      )}
    </div>
  );
}
