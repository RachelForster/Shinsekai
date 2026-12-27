import { ExternalLink, FolderInput, FolderOutput, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { openExternal } from "../../entities/files/repository";
import { useMobileDetailRoute } from "../../shared/hooks/useMobileDetailRoute";
import { useI18n } from "../../shared/i18n";
import { PluginSlot } from "../../shared/plugin/PluginSlot";
import {
  AutoSaveStatus,
  BottomSheetAction,
  BottomSheetDivider,
  MobileBatchButton,
  MobileDetailBar,
  MobileGroupList,
  PathPickerDialog,
  QueryErrorState,
} from "../../shared/ui";
import type { EffectPageContext } from "./effectContext";
import { EFFECT_RESOURCES_URL, normalizeEffect } from "./effectDraft";
import "./EffectMobileView.css";

interface EffectMobileViewProps {
  ctx: EffectPageContext;
  /** Changes each time a delete is confirmed, which sends the phone back to the list. */
  leaveDetailSignal: number;
  onOpenBatchManage?: () => void;
}

/** The phone's two screens for effects: the sets as rows, then one set's title bar and menu. */
export function EffectMobileView({ ctx, leaveDetailSignal, onOpenBatchManage }: EffectMobileViewProps) {
  const { t } = useI18n();
  const mobile = useMobileDetailRoute(leaveDetailSignal);
  const [importPickerOpen, setImportPickerOpen] = useState(false);
  const { cancelCreatingEffect, isCreating } = ctx;

  // Leaving a new, unsaved set by the back arrow drops it. Only leaving does: the cancel function
  // changes with the list, and a list that is refreshed must not take away what is being typed.
  const dropUnsavedRef = useRef<(() => void) | null>(null);
  dropUnsavedRef.current = isCreating ? cancelCreatingEffect : null;
  useEffect(() => {
    if (mobile.leftDetailCount > 0) {
      dropUnsavedRef.current?.();
    }
  }, [mobile.leftDetailCount]);

  // An import that ends while a set is open must not swap it for the imported one.
  const detailOpenRef = useRef(mobile.detailOpen);
  detailOpenRef.current = mobile.detailOpen;
  const importPacks = (paths: string[]) => ctx.importEffects(paths, () => detailOpenRef.current);

  const items = useMemo(
    () =>
      ctx.data
        .filter((effect) => !ctx.deletingNames.includes(effect.name))
        .map(normalizeEffect)
        .map((effect) => ({
          color: effect.color || undefined,
          name: effect.name,
          summary: t("effect.mobile.count", {
            audio: effect.audio_list.length,
            images: effect.image_list.length + effect.ambient_list.length,
          }),
        })),
    [ctx.data, ctx.deletingNames, t],
  );

  if (mobile.detailOpen) {
    const saveFailed = !ctx.inCreateMode && ctx.autoSavePhase === "error";
    const exporting = !ctx.inCreateMode && ctx.exportingName === ctx.currentEffectName;
    const exportingOther = !ctx.inCreateMode && ctx.exportPending && !exporting;
    return (
      <div className="effect-mobile-view" data-view="detail">
        <MobileDetailBar
          busyLabel={exporting && !saveFailed ? t("effect.mobile.exporting") : undefined}
          closeLabel={t("common.close")}
          menu={(close) => (
            <>
              <BottomSheetAction
                description={exportingOther ? t("effect.mobile.exportingOther") : undefined}
                disabled={ctx.inCreateMode || ctx.exportPending}
                icon={<FolderOutput />}
                label={t("effect.mobile.export")}
                onClick={() => {
                  close();
                  ctx.exportCurrentEffect();
                }}
              />
              <BottomSheetDivider />
              <BottomSheetAction
                danger
                disabled={ctx.inCreateMode}
                icon={<Trash2 />}
                label={t("effect.mobile.delete")}
                onClick={() => {
                  close();
                  ctx.requestDeleteEffect();
                }}
              />
            </>
          )}
          menuLabel={t("effect.mobile.menu")}
          name={ctx.inCreateMode ? t("effect.mobile.new") : ctx.currentEffectName}
          retry={saveFailed ? { label: t("common.retry"), onRetry: ctx.autoSaveRetry } : undefined}
          status={
            ctx.inCreateMode ? null : (
              <AutoSaveStatus
                errorMessage={ctx.autoSaveError}
                pendingIdentity={ctx.nameDirty}
                phase={ctx.autoSavePhase}
              />
            )
          }
        />
        <div className="effect-mobile-view__plugin-actions">
          <PluginSlot
            context={{
              entityId: ctx.isCreating ? undefined : ctx.selectedName || undefined,
              entityType: "effect",
              page: "effect",
            }}
            slot="effect-header-actions"
          />
        </div>
      </div>
    );
  }

  const loadError = ctx.isError ? (
    <QueryErrorState
      error={ctx.queryError}
      onRetry={ctx.refetchEffects}
      retryLabel={t("common.retry")}
      title={t("common.operationFailed")}
    />
  ) : null;

  if (ctx.isLoading || (loadError && !ctx.data.length)) {
    return (
      <div className="effect-mobile-view" data-view="list">
        {loadError}
      </div>
    );
  }

  return (
    <div className="effect-mobile-view" data-view="list">
      {onOpenBatchManage && items.length ? (
        <MobileBatchButton disabled={Boolean(ctx.identityPending) || ctx.savePending} onClick={onOpenBatchManage} />
      ) : null}
      {loadError}
      <MobileGroupList
        addKind="effect"
        addLabel={t("effect.mobile.add")}
        addSheet={(close) => (
          <>
            <BottomSheetAction
              icon={<Plus />}
              label={t("effect.mobile.new")}
              onClick={() => {
                close();
                ctx.startCreatingEffect();
                mobile.openDetail();
              }}
            />
            <BottomSheetAction
              description={ctx.importPending ? t("effect.mobile.importing") : undefined}
              disabled={ctx.importPending}
              icon={<FolderInput />}
              label={t("effect.mobile.import")}
              onClick={() => {
                close();
                setImportPickerOpen(true);
              }}
            />
            <BottomSheetAction
              icon={<ExternalLink />}
              label={t("effect.action.community")}
              onClick={() => {
                close();
                void openExternal(EFFECT_RESOURCES_URL);
              }}
            />
            <BottomSheetAction
              icon={<ExternalLink />}
              label={t("effect.action.uploadContribution")}
              onClick={() => {
                close();
                void openExternal(EFFECT_RESOURCES_URL);
              }}
            />
          </>
        )}
        busyLabel={ctx.importPending ? t("effect.mobile.importing") : undefined}
        closeLabel={t("common.close")}
        emptyBody={t("effect.mobile.emptyBody")}
        emptyTitle={t("effect.emptyTitle")}
        items={items}
        listLabel={t("effect.title")}
        onOpen={(name) => {
          ctx.selectEffect(name);
          mobile.openDetail();
        }}
      />
      <PathPickerDialog
        acceptedExtensions={[".ef"]}
        multiple
        onClose={() => setImportPickerOpen(false)}
        onSelect={(path) => importPacks([path])}
        onSelectMany={importPacks}
        open={importPickerOpen}
        title={t("common.import")}
      />
    </div>
  );
}
