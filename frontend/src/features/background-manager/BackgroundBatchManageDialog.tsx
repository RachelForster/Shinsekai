import { useMemo } from "react";

import type { Background } from "../../entities/config/types";
import { useI18n } from "../../shared/i18n";
import { BatchManageDialog, type BatchManageColumn } from "../../shared/ui";

interface BackgroundBatchManageDialogProps {
  backgrounds: Background[];
  onBatchDelete: (targets: Background[]) => Promise<string[]>;
  onBatchExport: (targets: Background[]) => Promise<void>;
  onClose: () => void;
  open: boolean;
}

export function BackgroundBatchManageDialog({
  backgrounds,
  onBatchDelete,
  onBatchExport,
  onClose,
  open,
}: BackgroundBatchManageDialogProps) {
  const { t } = useI18n();

  const columns = useMemo<BatchManageColumn<Background>[]>(
    () => [
      {
        header: t("background.batch.colName"),
        key: "name",
        primary: true,
        render: (background) => (
          <div className="batch-manage-name">
            <span className="batch-manage-name__text">{background.name}</span>
          </div>
        ),
        width: "40%",
      },
      {
        header: t("background.batch.colPrefix"),
        key: "prefix",
        mobileFullWidth: true,
        mobileLabel: t("background.batch.colPrefix"),
        render: (background) => <span className="batch-manage-code">{background.sprite_prefix || "-"}</span>,
        width: "26%",
      },
      {
        align: "center",
        header: t("background.batch.colImages"),
        key: "images",
        mobileLabel: t("background.batch.colImages"),
        render: (background) => <span className="batch-manage-count">{background.sprites?.length ?? 0}</span>,
        width: "17%",
      },
      {
        align: "center",
        header: t("background.batch.colBgm"),
        key: "bgm",
        mobileLabel: t("background.batch.colBgm"),
        render: (background) => <span className="batch-manage-count">{background.bgm_list?.length ?? 0}</span>,
        width: "17%",
      },
    ],
    [t],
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
