import { useEffect, useRef } from "react";

import { useI18n } from "../../../shared/i18n";
import { Button, EmptyState, QueryErrorState, type PageSectionDescriptor } from "../../../shared/ui";
import type { CharacterImportGuide, CharacterPageContext, CharacterSectionSlot } from "../characterContext";
import { CharacterMobileDetail } from "./CharacterMobileDetail";
import { CharacterMobileList } from "./CharacterMobileList";
import { useMobileCharacterRoute } from "./useMobileCharacterRoute";

interface CharacterMobileScreensProps {
  ctx: CharacterPageContext;
  onOpenBatchManage?: () => void;
  sections: readonly PageSectionDescriptor<CharacterPageContext, CharacterSectionSlot>[];
}

/** The character page on a phone: the list, or the one character that the address names. */
export function CharacterMobileScreens({ ctx, onOpenBatchManage, sections }: CharacterMobileScreensProps) {
  const { t } = useI18n();
  const { openCharacter, openList, openNewCharacter, screen, selectTab, tab } = useMobileCharacterRoute(ctx);

  // A character card that was just imported comes with a guide, shown on that character's own screen. The list opens
  // it by itself; when another screen shows by then, the guide waits until the character is opened by hand.
  const shownGuideRef = useRef<CharacterImportGuide | null>(null);
  useEffect(() => {
    const guide = ctx.importGuide ?? null;
    if (!guide || shownGuideRef.current === guide) {
      return;
    }
    if (screen.kind !== "list") {
      shownGuideRef.current = guide;
      return;
    }
    const imported = ctx.data.find((item) => item.name === guide.characterName);
    if (imported) {
      shownGuideRef.current = guide;
      openCharacter(imported);
    }
  }, [ctx.data, ctx.importGuide, openCharacter, screen.kind]);

  switch (screen.kind) {
    case "list":
      return (
        <CharacterMobileList
          ctx={ctx}
          onCreate={openNewCharacter}
          onOpen={openCharacter}
          onOpenBatchManage={onOpenBatchManage}
        />
      );
    case "create":
    case "detail":
      // One element for both, so that saving a new character does not rebuild the sections under the user's hands.
      return (
        <CharacterMobileDetail
          character={screen.kind === "detail" ? screen.character : undefined}
          ctx={ctx}
          onSelectTab={selectTab}
          sections={sections}
          tab={tab}
        />
      );
    case "loading":
      return (
        <p className="character-mobile-list__status" role="status">
          {t("character.loading")}
        </p>
      );
    case "failed":
      return (
        <QueryErrorState
          error={ctx.loadError}
          onRetry={ctx.reloadCharacters}
          retryLabel={t("common.retry")}
          title={t("common.operationFailed")}
        />
      );
    case "missing":
      return (
        <EmptyState
          action={
            <Button onClick={openList} variant="primary">
              {t("character.mobile.missing.back")}
            </Button>
          }
          body={t("character.mobile.missing.body")}
          title={t("character.mobile.missing.title")}
        />
      );
  }
}
