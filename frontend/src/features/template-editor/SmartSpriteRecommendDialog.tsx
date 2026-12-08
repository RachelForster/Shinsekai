import { Sparkles } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { AsyncButton, Button, Dialog } from "../../shared/ui";
import { SMART_SPRITE_RECOMMENDATION_THRESHOLD, type HighSpriteCountCharacter } from "./smartSpriteRecommendation";
import "./SmartSpriteRecommend.css";

interface SmartSpriteRecommendDialogProps {
  characters: readonly HighSpriteCountCharacter[];
  onContinueIndexed: () => void;
  onDismiss: () => void;
  onEnableAndStart: () => void;
  open: boolean;
  pending: boolean;
  systemManuallyEdited: boolean;
}

export function SmartSpriteRecommendDialog({
  characters,
  onContinueIndexed,
  onDismiss,
  onEnableAndStart,
  open,
  pending,
  systemManuallyEdited,
}: SmartSpriteRecommendDialogProps) {
  const { t } = useI18n();

  return (
    <Dialog
      bodyClassName="smart-sprite-dialog__body"
      className="smart-sprite-dialog"
      closeLabel={t("common.close")}
      dismissible={!pending}
      footer={
        <>
          <Button disabled={pending} onClick={onContinueIndexed}>
            {t("template.semanticMedia.recommend.continueIndexed")}
          </Button>
          <AsyncButton
            icon={<Sparkles aria-hidden className="button__icon" />}
            loading={pending}
            onClick={onEnableAndStart}
            variant="primary"
          >
            {pending ? t("template.semanticMedia.preparing") : t("template.semanticMedia.recommend.enableAndStart")}
          </AsyncButton>
        </>
      }
      onClose={onDismiss}
      open={open}
      title={t("template.semanticMedia.recommend.title")}
    >
      <p className="smart-sprite-dialog__description">
        {t("template.semanticMedia.recommend.dialogBody", {
          threshold: SMART_SPRITE_RECOMMENDATION_THRESHOLD,
        })}
      </p>
      {characters.length > 0 ? (
        <ul className="smart-sprite-dialog__list">
          {characters.map((character) => (
            <li className="smart-sprite-dialog__chip" key={character.name}>
              {t("template.semanticMedia.recommend.characterSpriteCount", {
                count: character.spriteCount,
                name: character.displayName,
              })}
            </li>
          ))}
        </ul>
      ) : null}
      {systemManuallyEdited ? (
        <p className="smart-sprite-dialog__hint">{t("template.semanticMedia.recommend.manualEditHint")}</p>
      ) : null}
    </Dialog>
  );
}
