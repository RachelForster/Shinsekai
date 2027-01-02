import { X } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import { makeThumbnail } from "./pictureMessage";
import "./agentImage.css";

/** The picture that goes with the message being written. */
export function AttachedPicture({
  disabled,
  image,
  onBroken,
  onLoaded,
  onRemove,
}: {
  disabled: boolean;
  image: string;
  onBroken: () => void;
  /** With a small preview of it, or null if the browser cannot make one. */
  onLoaded: (thumbnail: string | null) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="agent-image">
      <img
        alt={t("agent.image.attach")}
        onError={onBroken}
        onLoad={({ currentTarget }) => {
          if (currentTarget.naturalWidth && currentTarget.naturalHeight) onLoaded(makeThumbnail(currentTarget));
        }}
        src={image}
      />
      <small>{t("agent.image.privacy")}</small>
      <Button aria-label={t("agent.image.remove")} disabled={disabled} onClick={onRemove} type="button">
        <X size={16} />
      </Button>
    </div>
  );
}
