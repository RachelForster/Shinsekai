import { useEffect, useState } from "react";
import { Check, Ellipsis, Image as ImageIcon, Plus, Upload } from "lucide-react";

import { VISUAL_MEDIA_EXTENSIONS } from "../../../shared/assets/visualMedia";
import { useI18n } from "../../../shared/i18n";
import {
  AlertDialog,
  AsyncButton,
  BottomSheet,
  BottomSheetAction,
  Button,
  Dialog,
  EmptyState,
  PathPickerDialog,
  Switch,
  TextInput,
  VisualMedia,
} from "../../../shared/ui";
import { normalizeSpriteGroupName } from "../characterEditorUtils";
import type { CharacterSpritesSectionProps } from "../CharacterSpritesSection";
import { SpriteInspector } from "../SpriteInspector";
import { ALL_SPRITE_GROUPS, useSpriteGroupEditing } from "../useSpriteGroupEditing";
import { CharacterSpritesMobileMenu } from "./CharacterSpritesMobileMenu";
import "./CharacterSpritesMobile.css";

/** The sprites tab on a phone: outfit groups as pills, sprites three to a row, and the actions in a bar at the bottom. */
export function CharacterSpritesMobile(props: CharacterSpritesSectionProps) {
  const {
    draft,
    id,
    onApplySpriteGroups,
    onSelectSprite,
    selectedSprite,
    selectedSpriteIndex,
    spriteGroupsPending = false,
  } = props;
  const { t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const groups = useSpriteGroupEditing({
    activeSpriteGroup: props.activeSpriteGroup,
    draft,
    onActiveSpriteGroupChange: props.onActiveSpriteGroupChange,
    onApplySpriteGroups,
    onSelectSprite,
    selectedSpriteIndex,
    spriteGalleryItems: props.spriteGalleryItems,
  });
  const { activeSpriteGroup, batchSelectMode, checkedIndices, spriteGroups, visibleGalleryItems } = groups;
  const spriteCount = draft.sprites.length;
  const renaming = groups.renamingGroup !== null && groups.renamingGroup === activeSpriteGroup;

  useEffect(() => {
    setEditorOpen(false);
  }, [draft.name, spriteCount]);

  const closeEditor = () => {
    // A voice line is saved when its field loses the focus, which the back button does not take from it.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setEditorOpen(false);
  };

  return (
    <section className="character-sprites-mobile page-section-anchor" id={id}>
      <div aria-label={t("spriteGroup.assignLabel")} className="character-sprites-mobile__groups" role="group">
        <button
          aria-pressed={activeSpriteGroup === ALL_SPRITE_GROUPS}
          className="character-sprites-mobile__group"
          onClick={() => groups.selectGroup(ALL_SPRITE_GROUPS)}
          type="button"
        >
          {t("character.mobile.sprites.groupAll", { count: spriteCount })}
        </button>
        {onApplySpriteGroups
          ? spriteGroups.map((group) => (
              <button
                aria-pressed={activeSpriteGroup === group}
                className="character-sprites-mobile__group"
                key={group}
                onClick={() => groups.selectGroup(group)}
                type="button"
              >
                {t("character.mobile.sprites.groupCount", { count: groups.groupCounts[group] ?? 0, name: group })}
                {group === groups.defaultGroup ? (
                  <span className="character-sprites-mobile__group-badge">{t("spriteGroup.defaultBadge")}</span>
                ) : null}
              </button>
            ))
          : null}
        {onApplySpriteGroups ? (
          <button
            aria-expanded={groups.creatingGroupOpen}
            className="character-sprites-mobile__group character-sprites-mobile__group--add"
            onClick={() => groups.setCreatingGroupOpen((current) => !current)}
            type="button"
          >
            <Plus aria-hidden />
            {t("character.mobile.sprites.addGroup")}
          </button>
        ) : null}
      </div>

      {groups.creatingGroupOpen ? (
        <div className="character-sprites-mobile__group-editor">
          <TextInput
            aria-label={t("spriteGroup.newGroupPlaceholder")}
            autoFocus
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
            loading={spriteGroupsPending}
            onClick={groups.createGroup}
            variant="primary"
          >
            {t("spriteGroup.create")}
          </AsyncButton>
        </div>
      ) : null}

      {renaming ? (
        <div className="character-sprites-mobile__group-editor">
          <TextInput
            aria-label={t("spriteGroup.renamePrompt")}
            autoFocus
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
            loading={spriteGroupsPending}
            onClick={groups.confirmRename}
            variant="primary"
          >
            {t("common.save")}
          </AsyncButton>
          <Button onClick={groups.stopRename} variant="ghost">
            {t("common.cancel")}
          </Button>
        </div>
      ) : null}

      {batchSelectMode ? (
        <div className="character-sprites-mobile__selection">
          <span className="character-sprites-mobile__selection-count" role="status">
            {t("spriteGroup.batchSelectedCount", { count: checkedIndices.size })}
          </span>
          <Button onClick={groups.selectVisible} variant="ghost">
            {t("spriteGroup.batchSelectVisible")}
          </Button>
          <Button disabled={checkedIndices.size === 0} onClick={groups.clearChecked} variant="ghost">
            {t("spriteGroup.batchClearSelection")}
          </Button>
        </div>
      ) : null}

      {visibleGalleryItems.length > 0 ? (
        <ul className="character-sprites-mobile__grid">
          {visibleGalleryItems.map((item) => {
            const number = item.globalIndex + 1;
            const tag = item.meta || item.title;
            const checked = checkedIndices.has(item.globalIndex);
            return (
              <li key={item.id}>
                <button
                  aria-label={t("character.mobile.sprites.spriteLabel", { index: number, tag })}
                  aria-pressed={batchSelectMode ? checked : undefined}
                  className="character-sprites-mobile__card"
                  onClick={() => {
                    if (batchSelectMode) {
                      groups.toggleCheckedSprite(item.globalIndex);
                    } else {
                      onSelectSprite(item.globalIndex);
                      setEditorOpen(true);
                    }
                  }}
                  type="button"
                >
                  <span className="character-sprites-mobile__picture">
                    {item.videoSrc ? (
                      <VisualMedia alt="" autoPlay={false} loading="lazy" src={item.videoSrc} />
                    ) : item.imageSrc ? (
                      <img alt="" decoding="async" loading="lazy" src={item.imageSrc} />
                    ) : (
                      <ImageIcon aria-hidden className="character-sprites-mobile__placeholder" />
                    )}
                    {item.cornerLabel ? (
                      <span className="character-sprites-mobile__corner">{item.cornerLabel}</span>
                    ) : null}
                    {batchSelectMode ? (
                      <span aria-hidden className="character-sprites-mobile__check">
                        {checked ? <Check /> : null}
                      </span>
                    ) : null}
                  </span>
                  <span className="character-sprites-mobile__caption">
                    {number} · {tag}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={t("character.sprite.empty")} />
      )}

      {onApplySpriteGroups ? (
        <div className="character-sprites-mobile__fallback">
          <Switch
            checked={groups.fallbackToDefault}
            disabled={spriteGroupsPending}
            id="sprite-group-fallback-default"
            onChange={(event) => onApplySpriteGroups({ fallbackToDefaultGroup: event.currentTarget.checked })}
          >
            {t("spriteGroup.fallbackToDefault")}
          </Switch>
        </div>
      ) : null}

      <div className="character-sprites-mobile__bar">
        {batchSelectMode ? (
          <>
            <Button className="character-sprites-mobile__bar-side" onClick={groups.toggleBatchSelectMode}>
              {t("character.mobile.sprites.done")}
            </Button>
            <AsyncButton
              className="character-sprites-mobile__bar-main"
              disabled={checkedIndices.size === 0}
              loading={spriteGroupsPending}
              onClick={() => setMoveOpen(true)}
              variant="primary"
            >
              {t("spriteGroup.batchMoveTo")}
            </AsyncButton>
          </>
        ) : (
          <>
            <button
              aria-haspopup="dialog"
              aria-label={t("character.mobile.sprites.more")}
              className="character-sprites-mobile__bar-more"
              onClick={() => setMenuOpen(true)}
              type="button"
            >
              <Ellipsis aria-hidden />
            </button>
            {onApplySpriteGroups ? (
              <Button
                className="character-sprites-mobile__bar-side"
                disabled={!spriteCount}
                onClick={groups.toggleBatchSelectMode}
              >
                {t("character.mobile.sprites.multiSelect")}
              </Button>
            ) : null}
            <AsyncButton
              className="character-sprites-mobile__bar-main"
              icon={<Upload aria-hidden className="button__icon" />}
              loading={props.spriteUploadPending}
              onClick={() => setPickerOpen(true)}
              variant="primary"
            >
              {t("character.sprite.uploadImages")}
            </AsyncButton>
          </>
        )}
      </div>

      <CharacterSpritesMobileMenu
        groups={groups}
        onClose={() => setMenuOpen(false)}
        open={menuOpen}
        section={props}
        spriteCount={spriteCount}
      />

      <BottomSheet
        closeLabel={t("common.close")}
        onClose={() => setMoveOpen(false)}
        open={moveOpen}
        title={t("spriteGroup.batchMoveTo")}
      >
        {spriteGroups.map((group) => (
          <BottomSheetAction
            key={group}
            label={group}
            onClick={() => {
              setMoveOpen(false);
              groups.moveCheckedTo(group);
            }}
          />
        ))}
      </BottomSheet>

      <Dialog
        className="character-sprites-mobile__editor"
        closeLabel={t("common.close")}
        closeOnBackdrop
        onClose={closeEditor}
        open={editorOpen && Boolean(selectedSprite)}
        title={t("character.mobile.sprites.spriteTitle", { index: selectedSpriteIndex + 1 })}
      >
        {selectedSprite ? (
          <SpriteInspector
            emotionTagsPending={props.emotionTagsPending}
            onAssignGroup={
              onApplySpriteGroups
                ? (group) => onApplySpriteGroups({ assignments: { [String(selectedSpriteIndex)]: group } })
                : undefined
            }
            onPendingVoicePathChange={props.onPendingVoicePathChange}
            onSaveTags={props.onSaveTags}
            onSpriteDelete={props.onSpriteDelete}
            onSpriteTagChange={props.onSpriteTagChange}
            onSpriteVoiceDelete={props.onSpriteVoiceDelete}
            onSpriteVoiceTextBlur={props.onSpriteVoiceTextBlur}
            onSpriteVoiceTextChange={props.onSpriteVoiceTextChange}
            onSpriteVoiceTypeChange={props.onSpriteVoiceTypeChange}
            onSpriteVoiceUpload={props.onSpriteVoiceUpload}
            pendingVoicePath={props.pendingVoicePath}
            sprite={selectedSprite}
            spriteDeletePending={props.spriteDeletePending}
            spriteGroup={normalizeSpriteGroupName(selectedSprite.group)}
            spriteGroups={spriteGroups}
            spriteGroupsPending={spriteGroupsPending}
            spriteTag={props.selectedSpriteTag}
            voiceDeletePending={props.voiceDeletePending}
            voiceUploadPending={props.voiceUploadPending}
          />
        ) : null}
      </Dialog>

      <PathPickerDialog
        acceptedExtensions={VISUAL_MEDIA_EXTENSIONS}
        multiple
        mode="file"
        onClose={() => setPickerOpen(false)}
        onSelect={(path) => props.onSpriteUpload([path])}
        onSelectMany={props.onSpriteUpload}
        open={pickerOpen}
        title={t("character.sprite.selectImages")}
      />
      <AlertDialog
        body={t("spriteGroup.deleteConfirmBody", { group: groups.pendingDeleteGroup ?? "" })}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("spriteGroup.delete")}
        onCancel={() => groups.setPendingDeleteGroup(null)}
        onConfirm={groups.confirmDeleteGroup}
        open={Boolean(groups.pendingDeleteGroup)}
        title={t("spriteGroup.delete")}
      />
    </section>
  );
}
