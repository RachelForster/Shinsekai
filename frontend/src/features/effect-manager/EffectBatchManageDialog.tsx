import { useMemo } from "react";

import type { Effect } from "../../entities/config/types";
import { useOpenAssetFolder } from "../../entities/files/useOpenAssetFolder";
import { useI18n } from "../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../shared/platform/runtimeTarget";
import {
  BatchManageCountButton,
  BatchManageDialog,
  listBatchNames,
  resolveSafeSwatchColor,
  type BatchManageColumn,
  type BatchRunner,
} from "../../shared/ui";

interface EffectBatchManageDialogProps {
  deletePending?: boolean;
  effects: Effect[];
  onBatchDelete: BatchRunner<Effect>;
  onBatchExport: BatchRunner<Effect>;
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
  const { folderProps } = useOpenAssetFolder();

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
        render: (effect) => {
          const request = {
            category: "audio" as const,
            entityType: "effect" as const,
            ...(effect.id ? { id: effect.id } : {}),
            name: effect.name,
          };
          return (
            <BatchManageCountButton
              {...folderProps(request)}
              count={effect.audio_list?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("effect.batch.colAudio"),
                name: effect.name,
              })}
            />
          );
        },
        width: "16%",
      },
      {
        align: "center",
        header: t("effect.batch.colImages"),
        key: "images",
        render: (effect) => {
          const request = {
            category: "images" as const,
            entityType: "effect" as const,
            ...(effect.id ? { id: effect.id } : {}),
            name: effect.name,
          };
          return (
            <BatchManageCountButton
              {...folderProps(request)}
              count={effect.image_list?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("effect.batch.colImages"),
                name: effect.name,
              })}
            />
          );
        },
        width: "22%",
      },
      {
        align: "center",
        header: t("effect.batch.colAmbient"),
        key: "ambient",
        render: (effect) => {
          const request = {
            category: "ambient" as const,
            entityType: "effect" as const,
            ...(effect.id ? { id: effect.id } : {}),
            name: effect.name,
          };
          return (
            <BatchManageCountButton
              {...folderProps(request)}
              count={effect.ambient_list?.length ?? 0}
              label={t("common.batchOpenFolder", {
                folder: t("effect.batch.colAmbient"),
                name: effect.name,
              })}
            />
          );
        },
        width: "22%",
      },
    ],
    [folderProps, t],
  );

  return (
    <BatchManageDialog
      cancelLabel={t("common.cancel")}
      card={(effect) => ({
        color: resolveSafeSwatchColor(effect.color),
        name: effect.name,
        summary: t("effect.mobile.count", {
          audio: effect.audio_list?.length ?? 0,
          images: (effect.image_list?.length ?? 0) + (effect.ambient_list?.length ?? 0),
        }),
      })}
      clearSearchLabel={t("common.clearSearch")}
      clearSelectionLabel={t("common.clearSelection")}
      closeLabel={t("common.close")}
      columns={columns}
      deleteConfirmBody={(rows) =>
        t("effect.batch.deleteConfirmBody", {
          count: rows.length,
          names: listBatchNames(
            rows.map((item) => item.name),
            t,
          ),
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
      onBatchExport={isDesktopOnlyFeaturesHidden() ? undefined : onBatchExport}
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
