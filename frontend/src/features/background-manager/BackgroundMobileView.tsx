import { ExternalLink, FolderInput, FolderOutput, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { fileThumbnailUrl, openExternal } from "../../entities/files/repository";
import { isVideoMedia } from "../../shared/assets/visualMedia";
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
} from "../../shared/ui";
import { BACKGROUND_RESOURCES_URL, type BackgroundPageContext } from "./backgroundContext";
import "./BackgroundMobileView.css";

interface BackgroundMobileViewProps {
  ctx: BackgroundPageContext;
  /** Changes each time a delete is confirmed, which sends the phone back to the list. */
  leaveDetailSignal: number;
  onOpenBatchManage?: () => void;
}

/** The phone's two screens for backgrounds: the groups as cards, then one group's title bar and menu. */
export function BackgroundMobileView({ ctx, leaveDetailSignal, onOpenBatchManage }: BackgroundMobileViewProps) {
  const { t } = useI18n();
  const mobile = useMobileDetailRoute(leaveDetailSignal);
  const [importPickerOpen, setImportPickerOpen] = useState(false);
  const { cancelCreatingBackground, isCreating } = ctx;

  // Leaving a new, unsaved group by the back arrow drops it. Only leaving does: the cancel function
  // changes with the list, and a list that is refreshed must not take away what is being typed.
  const dropUnsavedRef = useRef<(() => void) | null>(null);
  dropUnsavedRef.current = isCreating ? cancelCreatingBackground : null;
  useEffect(() => {
    if (mobile.leftDetailCount > 0) {
      dropUnsavedRef.current?.();
    }
  }, [mobile.leftDetailCount]);

  // An import that ends while a group is open must not swap it for the imported one.
  const detailOpenRef = useRef(mobile.detailOpen);
  detailOpenRef.current = mobile.detailOpen;
  const importPacks = (paths: string[]) => ctx.importBackgrounds(paths, () => detailOpenRef.current);

  const items = useMemo(
    () =>
      ctx.data
        .filter((background) => !ctx.deletingNames.includes(background.name))
        .map((background) => ({
          name: background.name,
          summary: t("background.mobile.count", { count: background.sprites.length }),
          thumbnails: background.sprites
            .filter((sprite) => !isVideoMedia(sprite.path))
            .slice(0, 3)
            .map((sprite) => fileThumbnailUrl(sprite.path, 320)),
        })),
    [ctx.data, ctx.deletingNames, t],
  );

  if (mobile.detailOpen) {
    const saveFailed = !ctx.inCreateMode && ctx.autoSavePhase === "error";
    const exporting = !ctx.inCreateMode && ctx.exportingName === ctx.currentBackgroundName;
    const exportingOther = !ctx.inCreateMode && ctx.exportPending && !exporting;
    return (
      <div className="background-mobile-view" data-view="detail">
        <MobileDetailBar
          busyLabel={exporting && !saveFailed ? t("background.mobile.exporting") : undefined}
          closeLabel={t("common.close")}
          menu={(close) => (
            <>
              <BottomSheetAction
                description={exportingOther ? t("background.mobile.exportingOther") : undefined}
                disabled={ctx.inCreateMode || ctx.exportPending}
                icon={<FolderOutput />}
                label={t("background.mobile.export")}
                onClick={() => {
                  close();
                  ctx.exportCurrentBackground();
                }}
              />
              <BottomSheetDivider />
              <BottomSheetAction
                danger
                disabled={ctx.inCreateMode}
                icon={<Trash2 />}
                label={t("background.mobile.delete")}
                onClick={() => {
                  close();
                  ctx.requestDeleteBackground();
                }}
              />
            </>
          )}
          menuLabel={t("background.mobile.menu")}
          name={ctx.inCreateMode ? t("background.mobile.new") : ctx.currentBackgroundName}
          retry={saveFailed ? { label: t("common.retry"), onRetry: ctx.autoSaveRetry } : undefined}
          status={
            ctx.inCreateMode ? null : (
              <AutoSaveStatus
                errorMessage={ctx.autoSaveError}
                pendingIdentity={ctx.nameDirty || ctx.spritePrefixDirty}
                phase={ctx.autoSavePhase}
              />
            )
          }
        />
        <div className="background-mobile-view__plugin-actions">
          <PluginSlot
            context={{
              entityId: ctx.isCreating ? undefined : ctx.selectedName || undefined,
              entityType: "background",
              page: "background",
            }}
            slot="background-header-actions"
          />
        </div>
      </div>
    );
  }

  if (ctx.isLoading || (ctx.isError && !ctx.data.length)) {
    return <div className="background-mobile-view" data-view="list" />;
  }

  return (
    <div className="background-mobile-view" data-view="list">
      {onOpenBatchManage && items.length ? (
        <MobileBatchButton
          disabled={ctx.identitySavingField !== null || Boolean(ctx.identityPending) || ctx.savePending}
          onClick={onOpenBatchManage}
        />
      ) : null}
      <MobileGroupList
        addKind="background"
        addLabel={t("background.mobile.add")}
        addSheet={(close) => (
          <>
            <BottomSheetAction
              icon={<Plus />}
              label={t("background.mobile.new")}
              onClick={() => {
                close();
                ctx.startCreatingBackground();
                mobile.openDetail();
              }}
            />
            <BottomSheetAction
              description={ctx.importPending ? t("background.mobile.importing") : undefined}
              disabled={ctx.importPending}
              icon={<FolderInput />}
              label={t("background.mobile.import")}
              onClick={() => {
                close();
                setImportPickerOpen(true);
              }}
            />
            <BottomSheetAction
              icon={<ExternalLink />}
              label={t("background.action.community")}
              onClick={() => {
                close();
                void openExternal(BACKGROUND_RESOURCES_URL);
              }}
            />
            <BottomSheetAction
              icon={<ExternalLink />}
              label={t("background.action.uploadContribution")}
              onClick={() => {
                close();
                void openExternal(BACKGROUND_RESOURCES_URL);
              }}
            />
          </>
        )}
        busyLabel={ctx.importPending ? t("background.mobile.importing") : undefined}
        closeLabel={t("common.close")}
        emptyBody={t("background.emptyBody")}
        emptyTitle={t("background.emptyTitle")}
        items={items}
        listLabel={t("background.groupListTitle")}
        onOpen={(name) => {
          ctx.selectBackground(name);
          mobile.openDetail();
        }}
      />
      <PathPickerDialog
        acceptedExtensions={[".bg"]}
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
