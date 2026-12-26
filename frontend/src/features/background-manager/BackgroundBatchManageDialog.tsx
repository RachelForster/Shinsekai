import { useMemo } from "react";

import type { Background } from "../../entities/config/types";
import { useOpenAssetFolder } from "../../entities/files/useOpenAssetFolder";
import { useI18n } from "../../shared/i18n";
import { BatchManageCountButton, BatchManageDialog, type BatchManageColumn } from "../../shared/ui";

interface BackgroundBatchManageDialogProps {
  backgrounds: Background[];
  deletePending?: boolean;
  onBatchDelete: (targets: Background[]) => Promise<string[]>;
  onBatchExport: (targets: Background[]) => Promise<void>;
  onClose: () => void;
  open: boolean;
}

export function BackgroundBatchManageDialog({
  backgrounds,
  deletePending = false,
  onBatchDelete,
  onBatchExport,
  onClose,
  open,
}: BackgroundBatchManageDialogProps) {
  const { t } = useI18n();
  const { isOpening, openFolder } = useOpenAssetFolder();

  const columns = useMemo<BatchManageColumn<Background>[]>(
    () => [
      {
        header: t("background.batch.colName"),
        key: "name",
        primary: true,
        render: (background) => (
          <div className="batch-manage-name">
            <span className="batch-manage-name__text" title={background.name}>
              {background.name}
            </span>
          </div>
        ),
        width: "38%",
      },
      {
        header: t("background.batch.colPrefix"),
        key: "prefix",
        render: (background) => (
          <span className="batch-manage-code" title={background.sprite_prefix || "-"}>
            {background.sprite_prefix || "-"}
          </span>
        ),
        width: "26%",
      },
      {
        align: "center",
        header: t("background.batch.colImages"),
        key: "images",
        render: (background) => {
          const request = {
            category: "images" as const,
            entityType: "background" as const,
            ...(background.id ? { id: background.id } : {}),
            name: background.name,
          };
          return (
            <BatchManageCountButton
              busy={isOpening(request)}
              count={background.sprites?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("background.batch.colImages"),
                name: background.name,
              })}
              onClick={() => void openFolder(request)}
            />
          );
        },
        width: "19%",
      },
      {
        align: "center",
        header: t("background.batch.colBgm"),
        key: "bgm",
        render: (background) => {
          const request = {
            category: "bgm" as const,
            entityType: "background" as const,
            ...(background.id ? { id: background.id } : {}),
            name: background.name,
          };
          return (
            <BatchManageCountButton
              busy={isOpening(request)}
              count={background.bgm_list?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("background.batch.colBgm"),
                name: background.name,
              })}
              onClick={() => void openFolder(request)}
            />
          );
        },
        width: "17%",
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
        t("background.batch.deleteConfirmBody", {
          count: rows.length,
          names: rows.map((item) => item.name).join(", "),
        })
      }
      deleteConfirmLabel={t("common.delete")}
      deleteConfirmTitle={(count) => t("background.batch.deleteConfirmTitle", { count })}
      deleteLabel={(count) => t("common.batchDeleteCount", { count })}
      deletePending={deletePending}
      description={t("background.batch.description")}
      emptyBody={t("background.emptyBody")}
      emptyTitle={t("background.emptyTitle")}
      exportLabel={(count) => t("common.batchExportCount", { count })}
      getRowKey={(background) => background.id || `name:${background.name}`}
      getRowSearchText={(background) => [background.name, background.sprite_prefix].filter(Boolean).join(" ")}
      noResultsTitle={t("common.batchNoResults")}
      onBatchDelete={onBatchDelete}
      onBatchExport={onBatchExport}
      onClose={onClose}
      open={open}
      rowSelectLabel={(background) => t("common.batchSelectItem", { name: background.name })}
      rows={backgrounds}
      searchPlaceholder={t("background.batch.searchPlaceholder")}
      selectAllLabel={t("common.selectAll")}
      selectedCountLabel={(count, total) => t("common.batchSelectedCount", { count, total })}
      title={t("background.batch.title")}
    />
  );
}
