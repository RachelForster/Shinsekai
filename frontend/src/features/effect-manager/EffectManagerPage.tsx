import { useMemo, useState } from "react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../shared/i18n";
import { usePluginPageSectionDescriptors } from "../../shared/plugin/PluginPageSections";
import { AlertDialog, PageSectionHost, useVisibleSectionNavItems } from "../../shared/ui";
import { EffectBatchManageDialog } from "./EffectBatchManageDialog";
import { EffectMobileView } from "./EffectMobileView";
import { EffectPageHeader } from "./EffectPageHeader";
import type { EffectPageContext } from "./effectContext";
import { EFFECT_MANAGER_SECTIONS } from "./effectSections";
import { useEffectPageController } from "./controllers/useEffectPageController";
import "./EffectManagerPage.css";

export function EffectManagerPage() {
  const { t } = useI18n();
  const ctx = useEffectPageController();
  const [batchManageOpen, setBatchManageOpen] = useState(false);
  const entityId = ctx.isCreating ? undefined : ctx.selectedName || undefined;
  const pluginSections = usePluginPageSectionDescriptors<EffectPageContext>(
    { entityId, entityType: "effect", page: "effect" },
    { context: { entityId, entityType: "effect", page: "effect" }, defaultSlot: "body", orderBase: 1000 },
  );
  const allSections = useMemo(() => [...EFFECT_MANAGER_SECTIONS, ...pluginSections], [pluginSections]);
  const navItems = useVisibleSectionNavItems(allSections, ctx);
  const isPhone = useIsPhoneViewport();
  const [deleteConfirmedCount, setDeleteConfirmedCount] = useState(0);
  const openBatchManage = ctx.batchDeleteEffects && ctx.batchExportEffects ? () => setBatchManageOpen(true) : undefined;

  return (
    <div className="page effect-page">
      <EffectPageHeader ctx={ctx} navItems={navItems} onOpenBatchManage={openBatchManage} />
      {isPhone ? (
        <EffectMobileView ctx={ctx} leaveDetailSignal={deleteConfirmedCount} onOpenBatchManage={openBatchManage} />
      ) : null}

      <section className="settings-grid effect-page__content">
        <PageSectionHost ctx={ctx} sections={allSections} />
      </section>

      <AlertDialog
        body={t("effect.delete.confirmBody", { name: ctx.pendingEffectDelete ?? "" })}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("common.delete")}
        onCancel={ctx.cancelDeleteEffect}
        onConfirm={() => {
          setDeleteConfirmedCount((count) => count + 1);
          ctx.confirmDeleteEffect();
        }}
        open={Boolean(ctx.pendingEffectDelete)}
        title={t("effect.delete.confirmTitle")}
      />

      {ctx.batchDeleteEffects && ctx.batchExportEffects ? (
        <EffectBatchManageDialog
          deletePending={ctx.identityPending || ctx.savePending}
          effects={ctx.data}
          onBatchDelete={ctx.batchDeleteEffects}
          onBatchExport={ctx.batchExportEffects}
          onClose={() => setBatchManageOpen(false)}
          open={batchManageOpen}
        />
      ) : null}
    </div>
  );
}
