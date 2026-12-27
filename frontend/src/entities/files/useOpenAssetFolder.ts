import { useCallback, useRef, useState } from "react";

import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import { canOpenComputerFolders } from "../../shared/platform/runtimeTarget";
import type { AssetFolderOpenRequest } from "../../shared/platform/types";
import { useOptionalToast } from "../../shared/ui/Toast";
import { openAssetFolder } from "./repository";

function assetFolderKey(request: AssetFolderOpenRequest): string {
  return `${request.entityType}:${request.id ?? ""}:${request.name}:${request.category}`;
}

export function useOpenAssetFolder() {
  const { t } = useI18n();
  const { showToast } = useOptionalToast();
  const pendingRef = useRef<Set<string>>(new Set());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());

  const openFolder = useCallback(
    async (request: AssetFolderOpenRequest) => {
      const key = assetFolderKey(request);
      if (pendingRef.current.has(key)) {
        return;
      }
      pendingRef.current.add(key);
      setPendingKeys(new Set(pendingRef.current));
      try {
        const result = await openAssetFolder(request);
        showToast({
          kind: "success",
          message: result.path,
          title: t("common.batchFolderOpened"),
        });
      } catch (error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("common.batchFolderOpenFailed"),
        });
      } finally {
        pendingRef.current.delete(key);
        setPendingKeys(new Set(pendingRef.current));
      }
    },
    [showToast, t],
  );

  const isOpening = useCallback(
    (request: AssetFolderOpenRequest) => pendingKeys.has(assetFolderKey(request)),
    [pendingKeys],
  );

  /** Props for a count that opens its folder, where this device can open one. */
  const folderProps = useCallback(
    (request: AssetFolderOpenRequest) => ({
      busy: isOpening(request),
      onClick: canOpenComputerFolders() ? () => void openFolder(request) : undefined,
    }),
    [isOpening, openFolder],
  );

  return { folderProps, isOpening, openFolder };
}
