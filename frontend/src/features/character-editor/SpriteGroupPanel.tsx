import { CheckSquare, FolderPlus, Pencil, Sparkles, Star, Trash2 } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { AsyncButton, Button, Select, Switch, TextInput } from "../../shared/ui";
import { DEFAULT_SPRITE_GROUP } from "./characterEditorUtils";
import { ALL_SPRITE_GROUPS, type SpriteGroupEditing, type SpriteGroupsPatch } from "./useSpriteGroupEditing";

interface SpriteGroupPanelProps {
  groups: SpriteGroupEditing;
  isSavedCharacter: boolean;
  onApplySpriteGroups: (patch: SpriteGroupsPatch) => void;
  onOpenSmartGroup?: () => void;
  pending: boolean;
  spriteCount: number;
}

/** The outfit-group tabs above the sprite gallery, with the tools that manage and fill the groups. */
export function SpriteGroupPanel({
  groups,
  isSavedCharacter,
  onApplySpriteGroups,
  onOpenSmartGroup,
  pending,
  spriteCount,
}: SpriteGroupPanelProps) {
  const { t } = useI18n();
  const { activeSpriteGroup, batchSelectMode, checkedIndices, defaultGroup, spriteGroups } = groups;

  return (
    <div className="sprite-group-panel">
      <div className="sprite-group-bar">
        <div className="sprite-group-tabs" role="tablist">
          <button
            aria-selected={activeSpriteGroup === ALL_SPRITE_GROUPS}
            className="sprite-group-tab"
            onClick={() => groups.selectGroup(ALL_SPRITE_GROUPS)}
            role="tab"
            type="button"
          >
            {t("spriteGroup.all", { count: spriteCount })}
          </button>
          {spriteGroups.map((group) => (
            <button
              aria-selected={activeSpriteGroup === group}
              className="sprite-group-tab"
              key={group}
              onClick={() => groups.selectGroup(group)}
              role="tab"
              type="button"
            >
              <span>{t("spriteGroup.tabCount", { count: groups.groupCounts[group] ?? 0, name: group })}</span>
              {group === defaultGroup ? (
                <span className="sprite-group-tab__badge">{t("spriteGroup.defaultBadge")}</span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="sprite-group-actions">
          <Switch
            checked={groups.fallbackToDefault}
            disabled={pending}
            id="sprite-group-fallback-default"
            onChange={(event) => onApplySpriteGroups({ fallbackToDefaultGroup: event.currentTarget.checked })}
          >
            {t("spriteGroup.fallbackToDefault")}
          </Switch>
          {onOpenSmartGroup ? (
            <Button
              disabled={!isSavedCharacter || !spriteCount}
              icon={<Sparkles aria-hidden className="button__icon" />}
              onClick={onOpenSmartGroup}
              variant="ghost"
            >
              {t("spriteGroup.autoGroup")}
            </Button>
          ) : null}
          <Button
            disabled={!spriteCount}
            icon={<CheckSquare aria-hidden className="button__icon" />}
            onClick={groups.toggleBatchSelectMode}
            variant={batchSelectMode ? "default" : "ghost"}
          >
            {t(batchSelectMode ? "spriteGroup.batchExitSelectMode" : "spriteGroup.batchSelectMode")}
          </Button>
          <Button
            icon={<FolderPlus aria-hidden className="button__icon" />}
            onClick={() => groups.setCreatingGroupOpen((current) => !current)}
            variant="default"
          >
            {t("spriteGroup.newGroup")}
          </Button>
        </div>
      </div>

      {groups.creatingGroupOpen ? (
        <div className="sprite-group-inline-editor">
          <TextInput
            aria-label={t("spriteGroup.newGroupPlaceholder")}
            onChange={(event) => groups.setNewGroupInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                groups.createGroup();
              }
            }}
            placeholder={t("spriteGroup.newGroupPlaceholder")}
            value={groups.newGroupInput}
          />
          <AsyncButton
            disabled={!groups.newGroupInput.trim()}
            loading={pending}
            onClick={groups.createGroup}
            variant="primary"
          >
            {t("spriteGroup.create")}
          </AsyncButton>
        </div>
      ) : null}

      {activeSpriteGroup !== ALL_SPRITE_GROUPS ? (
        <div className="sprite-group-manage-row">
          {activeSpriteGroup !== defaultGroup ? (
            <AsyncButton
              icon={<Star aria-hidden className="button__icon" />}
              loading={pending}
              onClick={() => onApplySpriteGroups({ defaultSpriteGroup: activeSpriteGroup })}
              variant="ghost"
            >
              {t("spriteGroup.setDefault")}
            </AsyncButton>
          ) : null}
          {activeSpriteGroup !== DEFAULT_SPRITE_GROUP ? (
            <>
              <Button
                icon={<Pencil aria-hidden className="button__icon" />}
                onClick={() => groups.startRename(activeSpriteGroup)}
                variant="ghost"
              >
                {t("spriteGroup.rename")}
              </Button>
              <Button
                icon={<Trash2 aria-hidden className="button__icon" />}
                onClick={() => groups.setPendingDeleteGroup(activeSpriteGroup)}
                variant="danger"
              >
                {t("spriteGroup.delete")}
              </Button>
            </>
          ) : null}
          {groups.renamingGroup === activeSpriteGroup ? (
            <div className="sprite-group-inline-editor">
              <TextInput
                aria-label={t("spriteGroup.renamePrompt")}
                onChange={(event) => groups.setRenameInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    groups.confirmRename();
                  }
                }}
                placeholder={t("spriteGroup.renamePrompt")}
                value={groups.renameInput}
              />
              <AsyncButton
                disabled={!groups.renameInput.trim() || groups.renameInput.trim() === activeSpriteGroup}
                loading={pending}
                onClick={groups.confirmRename}
                variant="primary"
              >
                {t("common.save")}
              </AsyncButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {batchSelectMode && spriteCount > 0 ? (
        <div className="sprite-batch-bar">
          <div className="sprite-batch-bar__selection">
            <Button onClick={groups.selectVisible} variant="ghost">
              {t("spriteGroup.batchSelectVisible")}
            </Button>
            <Button disabled={checkedIndices.size === 0} onClick={groups.clearChecked} variant="ghost">
              {t("spriteGroup.batchClearSelection")}
            </Button>
            <span className="inline-status">{t("spriteGroup.batchSelectedCount", { count: checkedIndices.size })}</span>
          </div>
          <div className="sprite-batch-bar__move">
            <Select
              aria-label={t("spriteGroup.batchMoveChoose")}
              onChange={(event) => groups.setBatchTargetGroup(event.target.value)}
              value={groups.batchTargetGroup}
            >
              <option value="">{t("spriteGroup.batchMoveChoose")}</option>
              {spriteGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </Select>
            <AsyncButton
              disabled={checkedIndices.size === 0 || !groups.batchTargetGroup}
              loading={pending}
              onClick={() => groups.moveCheckedTo(groups.batchTargetGroup)}
              variant="primary"
            >
              {t("spriteGroup.batchMoveTo")}
            </AsyncButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
