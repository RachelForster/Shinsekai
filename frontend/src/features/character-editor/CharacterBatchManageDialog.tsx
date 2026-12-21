import { useMemo } from "react";

import type { Character } from "../../entities/config/types";
import { useOpenAssetFolder } from "../../entities/files/useOpenAssetFolder";
import { useI18n } from "../../shared/i18n";
import { getCharacterDisplayName } from "../../shared/playerCharacterOptions";
import {
  BatchManageCountButton,
  BatchManageDialog,
  resolveSafeSwatchColor,
  type BatchManageColumn,
} from "../../shared/ui";
import { isSelfPersonaCharacter } from "./characterEditorUtils";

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
        width: "36%",
      },
      {
        header: t("character.batch.colPrefix"),
        key: "prefix",
        render: (character) => (
          <span className="batch-manage-code" title={character.sprite_prefix || "-"}>
            {character.sprite_prefix || "-"}
          </span>
        ),
        width: "26%",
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
        width: "17%",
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
        width: "21%",
      },
    ],
    [isOpening, openFolder, t],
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
      isRowDeleteDisabled={isSelfPersonaCharacter}
      noResultsTitle={t("common.batchNoResults")}
      onBatchDelete={onBatchDelete}
      onBatchExport={onBatchExport}
      onClose={onClose}
      open={open}
      protectedNote={(count) => t("character.batch.protectedNote", { count })}
      rowSelectLabel={(character) => t("common.batchSelectItem", { name: getCharacterDisplayName(character) })}
      rows={characters}
      searchPlaceholder={t("character.batch.searchPlaceholder")}
      selectAllLabel={t("common.selectAll")}
      selectedCountLabel={(count, total) => t("common.batchSelectedCount", { count, total })}
      title={t("character.batch.title")}
    />
  );
}
