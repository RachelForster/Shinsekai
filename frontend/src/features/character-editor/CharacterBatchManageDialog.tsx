import { useCallback, useEffect, useMemo, useState } from "react";
import { LockKeyhole, LockKeyholeOpen } from "lucide-react";

import { characterDeletionGuard, listCharacterDeletionLocks } from "../../entities/character/repository";
import type { Character } from "../../entities/config/types";
import { useOpenAssetFolder } from "../../entities/files/useOpenAssetFolder";
import { useI18n } from "../../shared/i18n";
import { getCharacterDisplayName } from "../../shared/playerCharacterOptions";
import {
  BatchManageCountButton,
  BatchManageDialog,
  IconButton,
  resolveSafeSwatchColor,
  type BatchManageColumn,
} from "../../shared/ui";
import { isSelfPersonaCharacter } from "./characterEditorUtils";
import { notifyCharacterLockChanged, subscribeCharacterLockChanged } from "./characterLockSync";
import "./CharacterBatchManageDialog.css";

interface CharacterBatchManageDialogProps {
  characters: Character[];
  deletePending?: boolean;
  onBatchDelete: (targets: Character[]) => Promise<string[]>;
  onBatchExport: (targets: Character[]) => Promise<void>;
  onClose: () => void;
  open: boolean;
}

export function CharacterBatchManageDialog({
  characters,
  deletePending = false,
  onBatchDelete,
  onBatchExport,
  onClose,
  open,
}: CharacterBatchManageDialogProps) {
  const { t } = useI18n();
  const { isOpening, openFolder } = useOpenAssetFolder();
  const [lockStates, setLockStates] = useState<Record<string, boolean>>({});
  const [locksLoadFailed, setLocksLoadFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set());
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());

  const characterIds = useMemo(
    () => Array.from(new Set(characters.map((character) => character.id).filter((id): id is string => Boolean(id)))),
    [characters],
  );
  const characterIdsKey = characterIds.join("\0");

  useEffect(() => {
    if (!open) {
      setLockStates({});
      setLocksLoadFailed(false);
      setSavingIds(new Set());
      setFailedIds(new Set());
      return;
    }
    if (characterIds.length === 0) {
      setLockStates({});
      setLocksLoadFailed(false);
      return;
    }
    let alive = true;
    setLocksLoadFailed(false);
    void listCharacterDeletionLocks(characterIds)
      .then((locks) => {
        if (!alive) return;
        setLockStates((current) => ({ ...current, ...locks }));
      })
      .catch(() => {
        if (alive) setLocksLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [characterIdsKey, open, retryToken]);

  useEffect(() => {
    if (!open) return;
    return subscribeCharacterLockChanged((changedId, nextLocked) => {
      setLockStates((current) => ({ ...current, [changedId]: nextLocked }));
      setFailedIds((current) => {
        if (!current.has(changedId)) return current;
        const next = new Set(current);
        next.delete(changedId);
        return next;
      });
    });
  }, [open]);

  const handleToggleLock = useCallback(
    async (id: string) => {
      if (savingIds.has(id)) {
        return;
      }
      const currentLocked = lockStates[id];
      if (currentLocked === undefined) {
        if (locksLoadFailed) {
          setRetryToken((value) => value + 1);
        }
        return;
      }
      setSavingIds((current) => {
        const next = new Set(current);
        next.add(id);
        return next;
      });
      setFailedIds((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      try {
        const result = await characterDeletionGuard(id, currentLocked ? "unlock" : "lock");
        setLockStates((current) => ({ ...current, [id]: result.locked }));
        if (result.ok) {
          notifyCharacterLockChanged(id, result.locked);
        } else {
          setFailedIds((current) => {
            const next = new Set(current);
            next.add(id);
            return next;
          });
        }
      } catch {
        setFailedIds((current) => {
          const next = new Set(current);
          next.add(id);
          return next;
        });
      } finally {
        setSavingIds((current) => {
          if (!current.has(id)) return current;
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [lockStates, locksLoadFailed, savingIds],
  );

  const hasMissingLocks = useMemo(
    () => characterIds.some((id) => lockStates[id] === undefined),
    [characterIds, lockStates],
  );

  const isRowDeleteDisabled = useCallback(
    (character: Character) => {
      if (!character.id) {
        return false;
      }
      return lockStates[character.id] !== false;
    },
    [lockStates],
  );

  const columns = useMemo<BatchManageColumn<Character>[]>(
    () => [
      {
        header: t("character.batch.colName"),
        key: "name",
        primary: true,
        render: (character) => (
          <div className="batch-manage-name">
            <span
              aria-hidden
              className="batch-manage-swatch"
              style={{ backgroundColor: resolveSafeSwatchColor(character.color) }}
            />
            <span className="batch-manage-name__text" title={getCharacterDisplayName(character)}>
              {getCharacterDisplayName(character)}
            </span>
            {isSelfPersonaCharacter(character) ? (
              <span className="batch-manage-badge">{t("character.selfPersona.badge")}</span>
            ) : null}
          </div>
        ),
        width: "37%",
      },
      {
        header: t("character.batch.colPrefix"),
        key: "prefix",
        render: (character) => (
          <span className="batch-manage-code" title={character.sprite_prefix || "-"}>
            {character.sprite_prefix || "-"}
          </span>
        ),
        width: "18%",
      },
      {
        align: "center",
        header: t("character.batch.colSprites"),
        key: "sprites",
        render: (character) => {
          const request = {
            category: "sprites" as const,
            entityType: "character" as const,
            ...(character.id ? { id: character.id } : {}),
            name: character.name,
          };
          return (
            <BatchManageCountButton
              busy={isOpening(request)}
              count={character.sprites?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("character.batch.colSprites"),
                name: getCharacterDisplayName(character),
              })}
              onClick={() => void openFolder(request)}
            />
          );
        },
        width: "13%",
      },
      {
        align: "center",
        header: t("character.batch.colVoiceRefs"),
        key: "voiceRefs",
        render: (character) => {
          const request = {
            category: "voice_refs" as const,
            entityType: "character" as const,
            ...(character.id ? { id: character.id } : {}),
            name: character.name,
          };
          return (
            <BatchManageCountButton
              busy={isOpening(request)}
              count={character.voice_references?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("character.batch.colVoiceRefs"),
                name: getCharacterDisplayName(character),
              })}
              onClick={() => void openFolder(request)}
            />
          );
        },
        width: "18%",
      },
      {
        align: "center",
        className: "character-batch-lock-cell",
        header: t("character.batch.colLock"),
        key: "lock",
        render: (character) => {
          const id = character.id;
          if (!id) {
            return <span className="batch-manage-code">-</span>;
          }
          const displayName = getCharacterDisplayName(character);
          const locked = lockStates[id];
          const isSaving = savingIds.has(id);
          const isFailed = failedIds.has(id) || (locked === undefined && locksLoadFailed);
          const isLoading = locked === undefined && !locksLoadFailed;
          const LockIcon = locked ? LockKeyhole : LockKeyholeOpen;
          const label = isFailed
            ? t("character.batch.lockFailedAction", { name: displayName })
            : isLoading
              ? t("character.batch.lockLoadingAction", { name: displayName })
              : locked
                ? t("character.batch.unlockAction", { name: displayName })
                : t("character.batch.lockAction", { name: displayName });
          const buttonClass = [
            "character-lock-toggle",
            "character-batch-lock-btn",
            locked ? "is-locked" : "",
            isFailed ? "is-failed" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <IconButton
              aria-pressed={locked === true}
              className={buttonClass}
              disabled={deletePending || isSaving || isLoading}
              label={label}
              onClick={() => void handleToggleLock(id)}
            >
              <LockIcon aria-hidden className="icon-button__icon" />
            </IconButton>
          );
        },
        width: "14%",
      },
    ],
    [deletePending, failedIds, handleToggleLock, isOpening, lockStates, locksLoadFailed, openFolder, savingIds, t],
  );

  return (
    <BatchManageDialog
      cancelLabel={t("common.cancel")}
      clearSearchLabel={t("common.clearSearch")}
      clearSelectionLabel={t("common.clearSelection")}
      closeLabel={t("common.close")}
      columns={columns}
      deleteConfirmBody={(rows) =>
        t("character.batch.deleteConfirmBody", {
          count: rows.length,
          names: rows.map((item) => getCharacterDisplayName(item)).join(", "),
        })
      }
      deleteConfirmLabel={t("common.delete")}
      deleteConfirmTitle={(count) => t("character.batch.deleteConfirmTitle", { count })}
      deleteLabel={(count) => t("common.batchDeleteCount", { count })}
      deletePending={deletePending}
      description={t("character.batch.description")}
      emptyBody={t("character.emptyBody")}
      emptyTitle={t("character.emptyTitle")}
      exportLabel={(count) => t("common.batchExportCount", { count })}
      getRowKey={(character) => character.id || `name:${character.name}`}
      getRowSearchText={(character) =>
        [getCharacterDisplayName(character), character.name, character.sprite_prefix].filter(Boolean).join(" ")
      }
      isRowDeleteDisabled={isRowDeleteDisabled}
      noResultsTitle={t("common.batchNoResults")}
      onBatchDelete={onBatchDelete}
      onBatchExport={onBatchExport}
      onClose={onClose}
      open={open}
      protectedNote={(count) =>
        locksLoadFailed && hasMissingLocks
          ? t("character.batch.lockLoadFailedNote")
          : hasMissingLocks
            ? t("character.batch.lockLoadingNote")
            : t("character.batch.protectedNote", { count })
      }
      rowSelectLabel={(character) => t("common.batchSelectItem", { name: getCharacterDisplayName(character) })}
      rows={characters}
      searchPlaceholder={t("character.batch.searchPlaceholder")}
      selectAllLabel={t("common.selectAll")}
      selectedCountLabel={(count, total) => t("common.batchSelectedCount", { count, total })}
      title={t("character.batch.title")}
    />
  );
}
