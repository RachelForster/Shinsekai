import { Crop, FolderInput, Pencil, Sparkles, Star, Tags, Trash2, WandSparkles } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { BottomSheet, BottomSheetAction, BottomSheetDivider } from "../../../shared/ui";
import { DEFAULT_SPRITE_GROUP } from "../characterEditorUtils";
import type { CharacterSpritesSectionProps } from "../CharacterSpritesSection";
import { ALL_SPRITE_GROUPS, type SpriteGroupEditing } from "../useSpriteGroupEditing";

interface CharacterSpritesMobileMenuProps {
  groups: SpriteGroupEditing;
  onClose: () => void;
  open: boolean;
  section: CharacterSpritesSectionProps;
  spriteCount: number;
}

/** Everything the sprites tab can do besides uploading and multi-select, with the deleting rows last. */
export function CharacterSpritesMobileMenu({
  groups,
  onClose,
  open,
  section,
  spriteCount,
}: CharacterSpritesMobileMenuProps) {
  const { t } = useI18n();
  const { onApplySpriteGroups } = section;
  const activeGroup = groups.activeSpriteGroup;
  const group = onApplySpriteGroups && activeGroup !== ALL_SPRITE_GROUPS ? activeGroup : null;
  const run = (action?: () => void) => () => {
    onClose();
    action?.();
  };

  return (
    <BottomSheet
      closeLabel={t("common.close")}
      onClose={onClose}
      open={open}
      title={t("character.mobile.sprites.more")}
    >
      <BottomSheetAction
        disabled={!spriteCount}
        icon={<Tags />}
        label={t("character.sprite.batchTags")}
        onClick={run(section.onOpenBulkTags)}
      />
      {section.onOpenPortraitCrop ? (
        <BottomSheetAction
          description={t("character.sprite.portraitCropTitle")}
          disabled={!spriteCount}
          icon={<Crop />}
          label={t("character.sprite.portraitCrop")}
          onClick={run(section.onOpenPortraitCrop)}
        />
      ) : null}
      {section.autoLabelAvailable ? (
        <BottomSheetAction
          disabled={(section.autoLabelDisabled ?? true) || section.autoLabelPending}
          icon={<Sparkles />}
          label={t("mediaAutoLabel.action")}
          onClick={run(section.onAutoLabel)}
        />
      ) : null}
      {onApplySpriteGroups && section.onOpenSmartGroup ? (
        <BottomSheetAction
          disabled={!section.isSavedCharacter || !spriteCount}
          icon={<FolderInput />}
          label={t("spriteGroup.autoGroup")}
          onClick={run(section.onOpenSmartGroup)}
        />
      ) : null}
      {isDesktopOnlyFeaturesHidden() ? null : (
        <BottomSheetAction
          description={section.generateHint}
          disabled={section.generateDisabled}
          icon={<WandSparkles />}
          label={t("character.sprite.generate")}
          onClick={run(section.onGenerate)}
        />
      )}
      {group && group !== groups.defaultGroup ? (
        <BottomSheetAction
          description={group}
          disabled={section.spriteGroupsPending}
          icon={<Star />}
          label={t("spriteGroup.setDefault")}
          onClick={run(() => onApplySpriteGroups?.({ defaultSpriteGroup: group }))}
        />
      ) : null}
      {group && group !== DEFAULT_SPRITE_GROUP ? (
        <BottomSheetAction
          description={group}
          icon={<Pencil />}
          label={t("spriteGroup.rename")}
          onClick={run(() => groups.startRename(group))}
        />
      ) : null}
      <BottomSheetDivider />
      {group && group !== DEFAULT_SPRITE_GROUP ? (
        <BottomSheetAction
          danger
          description={group}
          icon={<Trash2 />}
          label={t("spriteGroup.delete")}
          onClick={run(() => groups.setPendingDeleteGroup(group))}
        />
      ) : null}
      <BottomSheetAction
        danger
        icon={<Trash2 />}
        label={t("character.sprite.clear")}
        onClick={run(section.onClearSprites)}
      />
    </BottomSheet>
  );
}
