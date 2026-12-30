import { useState } from "react";
import { Crop, Sparkles, Tags, Trash2, Upload, Volume2 } from "lucide-react";

import type { Character, Sprite } from "../../entities/config/types";
import { VISUAL_MEDIA_EXTENSIONS } from "../../shared/assets/visualMedia";
import { useI18n } from "../../shared/i18n";
import type { SpriteVoiceType } from "../../shared/platform/types";
import type { ImageAssetGalleryItem } from "../../shared/ui";
import { AlertDialog, AsyncButton, Button, EmptyState, ImageAssetGallery, PathPickerDialog } from "../../shared/ui";
import { normalizeSpriteGroupName } from "./characterEditorUtils";
import { SpriteGroupPanel } from "./SpriteGroupPanel";
import { SpriteInspector } from "./SpriteInspector";
import { useSpriteGroupEditing, type SpriteGroupsPatch } from "./useSpriteGroupEditing";

export type { SpriteGroupsPatch } from "./useSpriteGroupEditing";

export interface CharacterSpritesSectionProps {
  activeSpriteGroup?: string;
  autoLabelAvailable?: boolean;
  autoLabelDisabled?: boolean;
  autoLabelPending?: boolean;
  draft: Character;
  emotionTagsPending: boolean;
  generateDisabled?: boolean;
  generateHint?: string;
  id?: string;
  isSavedCharacter?: boolean;
  onActiveSpriteGroupChange?: (group: string) => void;
  onApplySpriteGroups?: (patch: SpriteGroupsPatch) => void;
  onAutoLabel?: () => void;
  onClearSprites: () => void;
  onGenerate?: () => void;
  onOpenBulkTags: () => void;
  onOpenPortraitCrop?: () => void;
  onOpenSmartGroup?: () => void;
  onPendingVoicePathChange: (path: string) => void;
  onSaveTags: () => void;
  onSelectSprite: (index: number) => void;
  onSpriteDelete: () => void;
  onSpriteTagChange: (value: string) => void;
  onSpriteUpload: (paths: string[]) => void;
  onSpriteVoiceDelete: () => void;
  onSpriteVoiceTextBlur: (text: string) => void;
  onSpriteVoiceTextChange: (value: string) => void;
  onSpriteVoiceTypeChange: (value: SpriteVoiceType) => void;
  onSpriteVoiceUpload: () => void;
  pendingVoicePath: string;
  selectedSprite?: Sprite;
  selectedSpriteIndex: number;
  selectedSpriteTag: string;
  spriteDeletePending: boolean;
  spriteGalleryItems: ImageAssetGalleryItem[];
  spriteGroupsPending?: boolean;
  spriteUploadPending: boolean;
  voiceDeletePending: boolean;
  voiceUploadPending: boolean;
}

export function CharacterSpritesSection({
  activeSpriteGroup: controlledActiveGroup,
  autoLabelAvailable = false,
  autoLabelDisabled = true,
  autoLabelPending = false,
  draft,
  emotionTagsPending,
  generateDisabled = false,
  generateHint,
  id,
  isSavedCharacter = false,
  onActiveSpriteGroupChange,
  onApplySpriteGroups,
  onAutoLabel,
  onClearSprites,
  onGenerate,
  onOpenBulkTags,
  onOpenPortraitCrop,
  onOpenSmartGroup,
  onPendingVoicePathChange,
  onSaveTags,
  onSelectSprite,
  onSpriteDelete,
  onSpriteTagChange,
  onSpriteUpload,
  onSpriteVoiceDelete,
  onSpriteVoiceTextBlur,
  onSpriteVoiceTextChange,
  onSpriteVoiceTypeChange,
  onSpriteVoiceUpload,
  pendingVoicePath,
  selectedSprite,
  selectedSpriteIndex,
  selectedSpriteTag,
  spriteDeletePending,
  spriteGalleryItems,
  spriteGroupsPending = false,
  spriteUploadPending,
  voiceDeletePending,
  voiceUploadPending,
}: CharacterSpritesSectionProps) {
  const { t } = useI18n();
  const [spritePickerOpen, setSpritePickerOpen] = useState(false);
  const groups = useSpriteGroupEditing({
    activeSpriteGroup: controlledActiveGroup,
    draft,
    onActiveSpriteGroupChange,
    onApplySpriteGroups,
    onSelectSprite,
    selectedSpriteIndex,
    spriteGalleryItems,
  });
  const { batchSelectMode, checkedIndices, visibleGalleryItems } = groups;

  return (
    <section className="section page-section-anchor" id={id}>
      <div className="section__header">
        <h2 className="section__title">{t("character.section.sprites")}</h2>
        <div className="page__actions">
          <Button icon={<Trash2 aria-hidden className="button__icon" />} onClick={onClearSprites} variant="danger">
            {t("character.sprite.clear")}
          </Button>
          {autoLabelAvailable ? (
            <AsyncButton
              disabled={autoLabelDisabled}
              icon={<Sparkles aria-hidden className="button__icon" />}
              loading={autoLabelPending}
              onClick={onAutoLabel}
              variant="ghost"
            >
              {t("mediaAutoLabel.action")}
            </AsyncButton>
          ) : null}
          <Button
            disabled={!draft.sprites.length}
            icon={<Tags aria-hidden className="button__icon" />}
            onClick={onOpenBulkTags}
            variant="ghost"
          >
            {t("character.sprite.batchTags")}
          </Button>
          {onOpenPortraitCrop ? (
            <Button
              disabled={!draft.sprites.length}
              icon={<Crop aria-hidden className="button__icon" />}
              onClick={onOpenPortraitCrop}
              tooltip={t("character.sprite.portraitCropTitle")}
              variant="ghost"
            >
              {t("character.sprite.portraitCrop")}
            </Button>
          ) : null}
          <Button
            data-sprite-generation-trigger
            disabled={generateDisabled}
            icon={<Sparkles aria-hidden className="button__icon" />}
            onClick={onGenerate}
            tooltip={generateHint}
            variant="default"
          >
            {t("character.sprite.generate")}
          </Button>
          <AsyncButton
            icon={<Upload aria-hidden className="button__icon" />}
            loading={spriteUploadPending}
            onClick={() => setSpritePickerOpen(true)}
            variant="primary"
          >
            {t("character.sprite.uploadImages")}
          </AsyncButton>
        </div>
      </div>
      <PathPickerDialog
        acceptedExtensions={VISUAL_MEDIA_EXTENSIONS}
        multiple
        mode="file"
        onClose={() => setSpritePickerOpen(false)}
        onSelect={(path) => onSpriteUpload([path])}
        onSelectMany={onSpriteUpload}
        open={spritePickerOpen}
        title={t("character.sprite.selectImages")}
      />
      <div className="asset-editor">
        {onApplySpriteGroups ? (
          <SpriteGroupPanel
            groups={groups}
            isSavedCharacter={isSavedCharacter}
            onApplySpriteGroups={onApplySpriteGroups}
            onOpenSmartGroup={onOpenSmartGroup}
            pending={spriteGroupsPending}
            spriteCount={draft.sprites.length}
          />
        ) : null}

        {!draft.sprites.length ? <EmptyState title={t("character.sprite.empty")} /> : null}
        {selectedSprite ? (
          <div className="asset-gallery-layout asset-gallery-layout--character">
            {visibleGalleryItems.length > 0 ? (
              <ImageAssetGallery
                checkedIndices={batchSelectMode ? checkedIndices : undefined}
                items={visibleGalleryItems}
                onSelect={onSelectSprite}
                onToggleCheck={batchSelectMode ? groups.toggleCheckedSprite : undefined}
                selectedIndex={selectedSpriteIndex}
              />
            ) : (
              <EmptyState title={t("character.sprite.empty")} />
            )}
            <SpriteInspector
              emotionTagsPending={emotionTagsPending}
              onAssignGroup={
                onApplySpriteGroups
                  ? (group) => onApplySpriteGroups({ assignments: { [String(selectedSpriteIndex)]: group } })
                  : undefined
              }
              onPendingVoicePathChange={onPendingVoicePathChange}
              onSaveTags={onSaveTags}
              onSpriteDelete={onSpriteDelete}
              onSpriteTagChange={onSpriteTagChange}
              onSpriteVoiceDelete={onSpriteVoiceDelete}
              onSpriteVoiceTextBlur={onSpriteVoiceTextBlur}
              onSpriteVoiceTextChange={onSpriteVoiceTextChange}
              onSpriteVoiceTypeChange={onSpriteVoiceTypeChange}
              onSpriteVoiceUpload={onSpriteVoiceUpload}
              pendingVoicePath={pendingVoicePath}
              sprite={selectedSprite}
              spriteDeletePending={spriteDeletePending}
              spriteGroup={normalizeSpriteGroupName(selectedSprite.group)}
              spriteGroups={groups.spriteGroups}
              spriteGroupsPending={spriteGroupsPending}
              spriteTag={selectedSpriteTag}
              voiceDeletePending={voiceDeletePending}
              voiceUploadPending={voiceUploadPending}
            />
          </div>
        ) : null}
      </div>
      <div className="inline-status">
        <Volume2 aria-hidden className="button__icon" />
        {t("character.sprite.voiceHint")}
      </div>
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
