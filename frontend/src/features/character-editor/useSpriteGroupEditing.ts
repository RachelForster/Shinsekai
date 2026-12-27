import { useEffect, useMemo, useState } from "react";

import type { Character } from "../../entities/config/types";
import type { ImageAssetGalleryItem } from "../../shared/ui";
import { normalizeSpriteGroupName, resolveCharacterSpriteGroups } from "./characterEditorUtils";

export const ALL_SPRITE_GROUPS = "__all__";

export interface SpriteGroupsPatch {
  assignments?: Record<string, string>;
  defaultSpriteGroup?: string;
  deleteGroup?: string;
  fallbackToDefaultGroup?: boolean;
  spriteGroups?: string[];
}

export type SpriteGalleryEntry = ImageAssetGalleryItem & { globalIndex: number; spriteGroup: string };

interface SpriteGroupEditingOptions {
  activeSpriteGroup?: string;
  draft: Character;
  onActiveSpriteGroupChange?: (group: string) => void;
  onApplySpriteGroups?: (patch: SpriteGroupsPatch) => void;
  onSelectSprite: (index: number) => void;
  selectedSpriteIndex: number;
  spriteGalleryItems: ImageAssetGalleryItem[];
}

/** The outfit groups of one character: which group is shown, and creating, renaming, deleting and filling groups. */
export function useSpriteGroupEditing({
  activeSpriteGroup: controlledActiveGroup,
  draft,
  onActiveSpriteGroupChange,
  onApplySpriteGroups,
  onSelectSprite,
  selectedSpriteIndex,
  spriteGalleryItems,
}: SpriteGroupEditingOptions) {
  const [internalActiveGroup, setInternalActiveGroup] = useState(ALL_SPRITE_GROUPS);
  const activeSpriteGroup = controlledActiveGroup ?? internalActiveGroup;
  const setActiveSpriteGroup = (nextGroup: string) => {
    if (onActiveSpriteGroupChange) {
      onActiveSpriteGroupChange(nextGroup);
    } else {
      setInternalActiveGroup(nextGroup);
    }
  };

  const [newGroupInput, setNewGroupInput] = useState("");
  const [creatingGroupOpen, setCreatingGroupOpen] = useState(false);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<string | null>(null);
  const [batchSelectMode, setBatchSelectMode] = useState(false);
  const [checkedIndices, setCheckedIndices] = useState<Set<number>>(() => new Set());
  const [batchTargetGroup, setBatchTargetGroup] = useState("");

  useEffect(() => {
    setCreatingGroupOpen(false);
    setNewGroupInput("");
    setRenamingGroup(null);
    setRenameInput("");
    setPendingDeleteGroup(null);
    setBatchSelectMode(false);
    setCheckedIndices(new Set());
    setBatchTargetGroup("");
  }, [draft.name]);

  const spriteGroups = useMemo(() => resolveCharacterSpriteGroups(draft), [draft]);
  const defaultGroup = normalizeSpriteGroupName(draft.default_sprite_group);
  const fallbackToDefault = draft.fallback_to_default_group ?? true;

  useEffect(() => {
    if (activeSpriteGroup !== ALL_SPRITE_GROUPS && !spriteGroups.includes(activeSpriteGroup)) {
      setActiveSpriteGroup(ALL_SPRITE_GROUPS);
    }
  }, [activeSpriteGroup, spriteGroups]);

  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const group of spriteGroups) {
      counts[group] = 0;
    }
    for (const sprite of draft.sprites) {
      const group = normalizeSpriteGroupName(sprite.group);
      counts[group] = (counts[group] ?? 0) + 1;
    }
    return counts;
  }, [draft.sprites, spriteGroups]);

  const visibleGalleryItems = useMemo<SpriteGalleryEntry[]>(() => {
    const indexed = spriteGalleryItems.map((item, index) => {
      const globalIndex = item.globalIndex ?? index;
      const spriteGroup = normalizeSpriteGroupName(draft.sprites[globalIndex]?.group);
      return {
        ...item,
        globalIndex,
        secondaryBadge:
          activeSpriteGroup === ALL_SPRITE_GROUPS && spriteGroups.length > 1 ? spriteGroup : item.secondaryBadge,
        spriteGroup,
      };
    });
    if (activeSpriteGroup === ALL_SPRITE_GROUPS) {
      return indexed;
    }
    return indexed.filter((item) => item.spriteGroup === activeSpriteGroup);
  }, [activeSpriteGroup, draft.sprites, spriteGalleryItems, spriteGroups.length]);

  const selectGroup = (group: string) => {
    setActiveSpriteGroup(group);
    setRenamingGroup(null);
    if (group !== ALL_SPRITE_GROUPS) {
      const currentGroup = normalizeSpriteGroupName(draft.sprites[selectedSpriteIndex]?.group);
      if (currentGroup !== group) {
        const firstInGroup = draft.sprites.findIndex((sprite) => normalizeSpriteGroupName(sprite.group) === group);
        if (firstInGroup >= 0) {
          onSelectSprite(firstInGroup);
        }
      }
    }
  };

  const createGroup = () => {
    const trimmed = newGroupInput.trim();
    if (!trimmed || !onApplySpriteGroups) {
      return;
    }
    const nextGroups = spriteGroups.includes(trimmed) ? spriteGroups : [...spriteGroups, trimmed];
    onApplySpriteGroups({ spriteGroups: nextGroups });
    setNewGroupInput("");
    setCreatingGroupOpen(false);
    setActiveSpriteGroup(trimmed);
  };

  const confirmRename = () => {
    const target = renamingGroup;
    const trimmed = renameInput.trim();
    if (!target || !trimmed || trimmed === target || !onApplySpriteGroups) {
      setRenamingGroup(null);
      return;
    }
    const nextGroups = Array.from(new Set(spriteGroups.map((group) => (group === target ? trimmed : group))));
    const assignments: Record<string, string> = {};
    draft.sprites.forEach((sprite, index) => {
      if (normalizeSpriteGroupName(sprite.group) === target) {
        assignments[String(index)] = trimmed;
      }
    });
    onApplySpriteGroups({
      assignments,
      defaultSpriteGroup: defaultGroup === target ? trimmed : defaultGroup,
      spriteGroups: nextGroups,
    });
    setRenamingGroup(null);
    setRenameInput("");
    setActiveSpriteGroup(trimmed);
  };

  const confirmDeleteGroup = () => {
    if (!pendingDeleteGroup || !onApplySpriteGroups) {
      setPendingDeleteGroup(null);
      return;
    }
    const target = pendingDeleteGroup;
    setPendingDeleteGroup(null);
    onApplySpriteGroups({ deleteGroup: target });
    if (activeSpriteGroup === target) {
      setActiveSpriteGroup(ALL_SPRITE_GROUPS);
    }
  };

  const toggleCheckedSprite = (globalIndex: number) => {
    setCheckedIndices((current) => {
      const next = new Set(current);
      if (next.has(globalIndex)) {
        next.delete(globalIndex);
      } else {
        next.add(globalIndex);
      }
      return next;
    });
  };

  const selectVisible = () => {
    setCheckedIndices((current) => {
      const next = new Set(current);
      for (const item of visibleGalleryItems) {
        next.add(item.globalIndex);
      }
      return next;
    });
  };

  const moveCheckedTo = (group: string) => {
    if (!onApplySpriteGroups || !group || checkedIndices.size === 0) {
      return;
    }
    const assignments: Record<string, string> = {};
    for (const index of checkedIndices) {
      assignments[String(index)] = group;
    }
    onApplySpriteGroups({ assignments });
    setCheckedIndices(new Set());
  };

  return {
    activeSpriteGroup,
    batchSelectMode,
    batchTargetGroup,
    checkedIndices,
    clearChecked: () => setCheckedIndices(new Set()),
    confirmDeleteGroup,
    confirmRename,
    createGroup,
    creatingGroupOpen,
    defaultGroup,
    fallbackToDefault,
    groupCounts,
    moveCheckedTo,
    newGroupInput,
    pendingDeleteGroup,
    renameInput,
    renamingGroup,
    selectGroup,
    selectVisible,
    setBatchTargetGroup,
    setCreatingGroupOpen,
    setNewGroupInput,
    setPendingDeleteGroup,
    setRenameInput,
    spriteGroups,
    startRename: (group: string) => {
      setRenamingGroup(group);
      setRenameInput(group);
    },
    stopRename: () => setRenamingGroup(null),
    toggleBatchSelectMode: () => {
      setBatchSelectMode((current) => !current);
      setCheckedIndices(new Set());
    },
    toggleCheckedSprite,
    visibleGalleryItems,
  };
}

export type SpriteGroupEditing = ReturnType<typeof useSpriteGroupEditing>;
