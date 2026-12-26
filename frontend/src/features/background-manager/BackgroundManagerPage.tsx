import { useMemo, useState } from "react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../shared/i18n";
import { usePluginPageSectionDescriptors } from "../../shared/plugin/PluginPageSections";
import { AlertDialog, EmptyState, PageSectionHost, QueryErrorState, useVisibleSectionNavItems } from "../../shared/ui";
import { BackgroundBatchManageDialog } from "./BackgroundBatchManageDialog";
import { BackgroundMobileView } from "./BackgroundMobileView";
import { BackgroundPageHeader } from "./BackgroundPageHeader";
import type { BackgroundPageContext } from "./backgroundContext";
import { BACKGROUND_MANAGER_SECTIONS } from "./backgroundSections";
import { backgroundDeleteDialogCopy } from "./backgroundUtils";
import { useBackgroundPageController } from "./controllers/useBackgroundPageController";
import "./BackgroundManagerPage.css";

export function BackgroundManagerPage() {
  const { t } = useI18n();
  const ctx = useBackgroundPageController();
  const [batchManageOpen, setBatchManageOpen] = useState(false);
  const entityId = ctx.isCreating ? undefined : ctx.selectedName || undefined;
  const pluginSections = usePluginPageSectionDescriptors<BackgroundPageContext>(
    { entityId, entityType: "background", page: "background" },
    { context: { entityId, entityType: "background", page: "background" }, defaultSlot: "body", orderBase: 1000 },
  );
  const allSections = useMemo(() => [...BACKGROUND_MANAGER_SECTIONS, ...pluginSections], [pluginSections]);
  const navItems = useVisibleSectionNavItems(allSections, ctx);
  const isPhone = useIsPhoneViewport();
  const [deleteConfirmedCount, setDeleteConfirmedCount] = useState(0);
  const openBatchManage =
    ctx.batchDeleteBackgrounds && ctx.batchExportBackgrounds ? () => setBatchManageOpen(true) : undefined;
  const deleteCopy = ctx.pendingBackgroundDelete
    ? backgroundDeleteDialogCopy({ kind: "background", name: ctx.pendingBackgroundDelete }, t)
    : null;

  return (
    <div className="page background-page">
      <BackgroundPageHeader ctx={ctx} navItems={navItems} onOpenBatchManage={openBatchManage} />

      {ctx.isLoading || ctx.isError || (!ctx.isLoading && !ctx.isError && !ctx.data.length) ? (
        <div className="background-page__status">
          {ctx.isLoading ? <EmptyState title={t("background.loading")} /> : null}
          {ctx.isError ? (
            <QueryErrorState
              error={ctx.queryError}
              onRetry={ctx.refetchBackgrounds}
              retryLabel={t("common.retry")}
              title={t("common.operationFailed")}
            />
          ) : null}
          {!ctx.isLoading && !ctx.isError && !ctx.data.length && !isPhone ? (
            <EmptyState body={t("background.emptyBody")} title={t("background.emptyTitle")} />
          ) : null}
        </div>
      ) : null}
      {isPhone ? (
        <BackgroundMobileView ctx={ctx} leaveDetailSignal={deleteConfirmedCount} onOpenBatchManage={openBatchManage} />
      ) : null}

      <section className="settings-grid background-page__content">
        <PageSectionHost ctx={ctx} sections={allSections} />
      </section>

      <AlertDialog
        body={deleteCopy?.body ?? ""}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={deleteCopy?.confirmLabel ?? t("common.delete")}
        onCancel={ctx.cancelDeleteBackground}
        onConfirm={() => {
          setDeleteConfirmedCount((count) => count + 1);
          ctx.confirmDeleteBackground();
        }}
        open={Boolean(ctx.pendingBackgroundDelete)}
        title={deleteCopy?.title ?? t("common.delete")}
      />

      {ctx.batchDeleteBackgrounds && ctx.batchExportBackgrounds ? (
        <BackgroundBatchManageDialog
          backgrounds={ctx.data}
          deletePending={ctx.identitySavingField !== null || Boolean(ctx.identityPending) || ctx.savePending}
          onBatchDelete={ctx.batchDeleteBackgrounds}
          onBatchExport={ctx.batchExportBackgrounds}
          onClose={() => setBatchManageOpen(false)}
          open={batchManageOpen}
        />
      ) : null}
    </div>
  );
}
