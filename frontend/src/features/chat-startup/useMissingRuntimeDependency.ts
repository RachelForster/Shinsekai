import { useCallback } from "react";

import { installMissingRuntimeDependency } from "../../entities/chat/repository";
import { useI18n } from "../../shared/i18n";
import type { ChatSnapshot } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";

/**
 * A chat that could not start because a Python module is missing: offers to install it.
 * Returns whether that was the case, so the caller knows there is no chat to open.
 */
export function useMissingRuntimeDependency() {
  const { t } = useI18n();
  const { showToast } = useToast();

  return useCallback(
    async (snapshot: ChatSnapshot): Promise<boolean> => {
      const dependencyError = snapshot.runtimeDependencyError;
      if (!dependencyError) {
        return false;
      }
      const shouldInstall = window.confirm(
        t("runtimeDeps.installConfirm", {
          module: dependencyError.moduleName,
          package: dependencyError.packageName,
        }),
      );
      if (!shouldInstall) {
        showToast({ kind: "error", message: snapshot.dialogText, title: t("template.error.launchFailed") });
        return true;
      }
      try {
        const result = await installMissingRuntimeDependency({ moduleName: dependencyError.moduleName });
        showToast({
          kind: "success",
          message: result.message || t("runtimeDeps.installSucceeded"),
          title: t("runtimeDeps.installTitle"),
        });
      } catch (error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : t("runtimeDeps.installFailed"),
          title: t("runtimeDeps.installFailed"),
        });
      }
      return true;
    },
    [showToast, t],
  );
}
