import { useMemo } from "react";

import type { Effect } from "../../entities/config/types";
import { useI18n } from "../../shared/i18n";
import { BatchManageDialog, resolveSafeSwatchColor, type BatchManageColumn } from "../../shared/ui";

interface EffectBatchManageDialogProps {
  deletePending?: boolean;
  effects: Effect[];
  onBatchDelete: (targets: Effect[]) => Promise<string[]>;
  onBatchExport: (targets: Effect[]) => Promise<void>;
  onClose: () => void;
  open: boolean;
}

export function EffectBatchManageDialog({
  deletePending = false,
  effects,
  onBatchDelete,
  onBatchExport,
  onClose,
  open,
}: EffectBatchManageDialogProps) {
  const { t } = useI18n();

  const columns = useMemo<BatchManageColumn<Effect>[]>(
    () => [
      {
        header: t("effect.batch.colName"),
        key: "name",
        primary: true,
        render: (effect) => (
          <div className="batch-manage-name">
            <span
              aria-hidden
              className="batch-manage-swatch"
              style={{ backgroundColor: resolveSafeSwatchColor(effect.color) }}
            />
            <span className="batch-manage-name__text" title={effect.name}>
              {effect.name}
            </span>
          </div>
        ),
        width: "40%",
      },
      {
        align: "center",
        header: t("effect.batch.colAudio"),
        key: "audio",
        render: (effect) => <span className="batch-manage-count">{effect.audio_list?.length ?? 0}</span>,
        width: "16%",
      },
      {
        align: "center",
        header: t("effect.batch.colImages"),
        key: "images",
        render: (effect) => <span className="batch-manage-count">{effect.image_list?.length ?? 0}</span>,
        width: "22%",
      },
      {
        align: "center",
        header: t("effect.batch.colAmbient"),
        key: "ambient",
        render: (effect) => <span className="batch-manage-count">{effect.ambient_list?.length ?? 0}</span>,
        width: "22%",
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
        t("effect.batch.deleteConfirmBody", {
          count: rows.length,
          names: rows.map((item) => item.name).join(", "),
        })
      }
      deleteConfirmLabel={t("common.delete")}
      deleteConfirmTitle={(count) => t("effect.batch.deleteConfirmTitle", { count })}
      deleteLabel={(count) => t("common.batchDeleteCount", { count })}
      deletePending={deletePending}
      description={t("effect.batch.description")}
      emptyBody={t("effect.emptyBody")}
      emptyTitle={t("effect.emptyTitle")}
      exportLabel={(count) => t("common.batchExportCount", { count })}
      getRowKey={(effect) => effect.id || `name:${effect.name}`}
      getRowSearchText={(effect) => effect.name}
      noResultsTitle={t("common.batchNoResults")}
      onBatchDelete={onBatchDelete}
      onBatchExport={onBatchExport}
      onClose={onClose}
      open={open}
      rowSelectLabel={(effect) => t("common.batchSelectItem", { name: effect.name })}
      rows={effects}
      searchPlaceholder={t("effect.batch.searchPlaceholder")}
      selectAllLabel={t("common.selectAll")}
      selectedCountLabel={(count, total) => t("common.batchSelectedCount", { count, total })}
      title={t("effect.batch.title")}
    />
  );
}
