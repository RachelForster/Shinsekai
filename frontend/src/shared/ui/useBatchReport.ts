import { useCallback } from "react";

import { useI18n } from "../i18n";
import type { BatchSequenceResult } from "./batchSequence";
import { listBatchNames } from "./batchNames";
import { useToast } from "./Toast";

interface BatchReport<T> {
  action: "delete" | "export";
  /** Shown when nothing worked and the error has no text of its own. */
  fallback: string;
  nameOf: (item: T) => string;
  /** One of the files an export wrote; the message names its folder. */
  path?: string;
}

function folderOf(path: string | undefined): string {
  return path?.replace(/[\\/][^\\/]*$/, "") ?? "";
}

/** Says how a batch run ended, and which items it could not do. */
export function useBatchReport() {
  const { showToast } = useToast();
  const { t } = useI18n();

  return useCallback(
    <T>({ failed, succeeded }: BatchSequenceResult<T>, { action, fallback, nameOf, path }: BatchReport<T>) => {
      const exporting = action === "export";
      const folder = succeeded.length ? folderOf(path) : "";
      const savedIn = folder && folder !== path ? t("common.batchExportFolder", { folder }) : "";
      if (failed.length === 0) {
        if (succeeded.length > 0) {
          showToast({
            kind: "success",
            ...(savedIn ? { message: savedIn } : {}),
            title: t(exporting ? "common.batchExportComplete" : "common.batchDeleteComplete", {
              count: succeeded.length,
            }),
          });
        }
        return;
      }
      const firstError = failed[0]?.error;
      const counts = { failed: failed.length, succeeded: succeeded.length };
      const message =
        succeeded.length === 0
          ? firstError instanceof Error
            ? firstError.message
            : fallback
          : [
              t(exporting ? "common.batchExportPartial" : "common.batchDeletePartial", counts),
              t("common.batchFailedItems", {
                names: listBatchNames(
                  failed.map(({ item }) => nameOf(item)),
                  t,
                ),
              }),
              savedIn,
            ]
              .filter(Boolean)
              .join(" ");
      showToast({ kind: "error", message, title: t(exporting ? "common.exportFailed" : "common.deleteFailed") });
    },
    [showToast, t],
  );
}
