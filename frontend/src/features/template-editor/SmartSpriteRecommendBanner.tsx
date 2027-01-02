import { AlertTriangle, Sparkles } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { AsyncButton } from "../../shared/ui";
import { SMART_SPRITE_RECOMMENDATION_THRESHOLD, type HighSpriteCountCharacter } from "./smartSpriteRecommendation";
import "./SmartSpriteRecommend.css";

interface SmartSpriteRecommendBannerProps {
  characters: readonly HighSpriteCountCharacter[];
  onEnable: () => void;
  pending: boolean;
  visible: boolean;
}

export function SmartSpriteRecommendBanner({
  characters,
  onEnable,
  pending,
  visible,
}: SmartSpriteRecommendBannerProps) {
  const { t } = useI18n();

  if (!visible || !characters.length) {
    return null;
  }

  const characterList = characters
    .map((character) => character.displayName)
    .join(t("template.semanticMedia.recommend.listSeparator"));

  return (
    <div className="smart-sprite-banner" data-standalone-gpu="true" role="status">
      <div className="smart-sprite-banner__content">
        <AlertTriangle aria-hidden className="smart-sprite-banner__icon" />
        <p className="smart-sprite-banner__text">
          {t("template.semanticMedia.recommend.banner", {
            characters: characterList,
            threshold: SMART_SPRITE_RECOMMENDATION_THRESHOLD,
          })}
        </p>
      </div>
      <div className="smart-sprite-banner__actions">
        <AsyncButton
          icon={<Sparkles aria-hidden className="button__icon" />}
          loading={pending}
          onClick={onEnable}
          type="button"
        >
          {pending ? t("template.semanticMedia.preparing") : t("template.semanticMedia.recommend.enableAction")}
        </AsyncButton>
      </div>
    </div>
  );
}
