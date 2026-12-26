import { useState } from "react";
import { Ellipsis, Globe, Lock, LockOpen, RotateCcw, Share, Trash2 } from "lucide-react";

import type { Character } from "../../../entities/config/types";
import { openExternal } from "../../../entities/files/repository";
import { useI18n } from "../../../shared/i18n";
import { BottomSheet, BottomSheetAction, BottomSheetDivider, MobileTopBarSlot } from "../../../shared/ui";
import { CHARACTER_RESOURCES_URL, isSelfPersonaCharacter } from "../characterEditorUtils";
import { useCharacterDeletionLock } from "../useCharacterDeletionLock";
import { CharacterMobileBarButton } from "./CharacterMobileBarButton";

interface CharacterMobileActionsProps {
  /** The page is in the middle of something that deleting or resetting must not interrupt. */
  busy: boolean;
  character: Character;
  exportPending: boolean;
  onDelete: () => void;
  onExport: () => void;
  onResetPersona: () => void;
}

/** The title bar's right side for a saved character: the deletion lock, and a menu of what else can be done with it. */
export function CharacterMobileActions({
  busy,
  character,
  exportPending,
  onDelete,
  onExport,
  onResetPersona,
}: CharacterMobileActionsProps) {
  const { t } = useI18n();
  const lock = useCharacterDeletionLock(character.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const persona = isSelfPersonaCharacter(character);
  const { locked } = lock;
  const lockUnread = locked === null;
  const closeMenu = () => setMenuOpen(false);
  const lockedHint = locked ? t("character.mobile.more.lockedHint") : undefined;

  return (
    <>
      <MobileTopBarSlot slot="end">
        {character.id ? (
          lock.failed ? (
            <CharacterMobileBarButton
              disabled={busy || lock.saving}
              label={t("character.lock.failed")}
              onClick={() => void lock.toggle()}
            >
              <RotateCcw aria-hidden />
            </CharacterMobileBarButton>
          ) : (
            <CharacterMobileBarButton
              aria-pressed={locked === true}
              disabled={lockUnread || busy || lock.saving}
              label={t(locked ? "character.mobile.lock.on" : "character.mobile.lock.off")}
              onClick={() => void lock.toggle()}
            >
              {locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
            </CharacterMobileBarButton>
          )
        ) : null}
        <CharacterMobileBarButton
          aria-haspopup="dialog"
          label={t("character.mobile.more.title")}
          onClick={() => setMenuOpen(true)}
        >
          <Ellipsis aria-hidden />
        </CharacterMobileBarButton>
      </MobileTopBarSlot>

      <BottomSheet
        ariaLabel={t("character.mobile.more.title")}
        closeLabel={t("common.close")}
        onClose={closeMenu}
        open={menuOpen}
      >
        <BottomSheetAction
          disabled={exportPending}
          icon={<Share />}
          label={t("character.mobile.more.export")}
          onClick={() => {
            closeMenu();
            onExport();
          }}
        />
        <BottomSheetAction
          icon={<Globe />}
          label={t("character.mobile.more.contribute")}
          onClick={() => {
            closeMenu();
            void openExternal(CHARACTER_RESOURCES_URL);
          }}
        />
        <BottomSheetDivider />
        {persona ? (
          <BottomSheetAction
            danger
            description={lockedHint}
            disabled={busy || locked !== false}
            icon={<RotateCcw />}
            label={t("character.selfPersona.resetTitle")}
            onClick={() => {
              closeMenu();
              onResetPersona();
            }}
          />
        ) : null}
        {character.id || !persona ? (
          <BottomSheetAction
            danger
            description={lockedHint}
            disabled={busy || locked !== false || lock.saving}
            icon={<Trash2 />}
            label={t("character.delete.confirmTitle")}
            onClick={() => {
              closeMenu();
              onDelete();
            }}
          />
        ) : null}
      </BottomSheet>
    </>
  );
}
