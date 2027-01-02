import { Sparkles, X } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import type { CharacterImportGuide } from "./characterContext";
import "./CharacterImportGuideBanner.css";

interface CharacterImportGuideBannerProps {
  guide: CharacterImportGuide | null;
  onDismiss: () => void;
  onOpenSpriteWorkshop: () => void;
}

export function CharacterImportGuideBanner({
  guide,
  onDismiss,
  onOpenSpriteWorkshop,
}: CharacterImportGuideBannerProps) {
  const { t } = useI18n();
  if (!guide) {
    return null;
  }

  const lorebook = guide.lorebook;
  let lorebookMessage: string | null = null;
  if (lorebook && lorebook.entryCount > 0) {
    if (lorebook.bound && lorebook.knowledgeId) {
      lorebookMessage = t("character.cardImport.lorebookBound", {
        count: lorebook.savedCount || lorebook.entryCount,
        knowledgeId: lorebook.knowledgeId,
      });
    } else if (lorebook.status === "skipped_unavailable") {
      lorebookMessage = t("character.cardImport.lorebookSkipped", {
        count: lorebook.entryCount,
      });
    } else if (lorebook.status === "error") {
      lorebookMessage = t("character.cardImport.lorebookError");
    }
  }

  return (
    <section
      aria-label={t("character.cardImport.bannerTitle", { name: guide.characterName })}
      className="card character-import-guide"
      role="status"
    >
      <div className="character-import-guide__body">
        <div className="character-import-guide__title-row">
          <Sparkles aria-hidden className="character-import-guide__icon" size={16} />
          <strong>{t("character.cardImport.bannerTitle", { name: guide.characterName })}</strong>
        </div>
        <p className="character-import-guide__copy">
          {guide.spriteCount > 1
            ? t("character.cardImport.bannerBodyMulti", { count: guide.spriteCount })
            : t("character.cardImport.bannerBodySingle")}
        </p>
        {lorebookMessage ? <p className="character-import-guide__lorebook">{lorebookMessage}</p> : null}
      </div>
      <div className="character-import-guide__actions">
        <Button onClick={onOpenSpriteWorkshop} type="button" variant="primary">
          <Sparkles aria-hidden size={14} />
          {t("character.cardImport.openSpriteWorkshop")}
        </Button>
        <Button aria-label={t("character.cardImport.dismiss")} onClick={onDismiss} type="button" variant="ghost">
          <X aria-hidden size={14} />
          {t("character.cardImport.dismiss")}
        </Button>
      </div>
    </section>
  );
}
