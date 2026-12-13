import { Monitor, Smartphone } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import type { StageTier } from "../../stageTier";
import { PREVIEW_SLIDER_MAX, previewPositionForWidth, previewSizeAt } from "./previewViewportSize";

/** One slider for the preview's size, from a portrait phone to a wide desktop window. */
export function PreviewViewportSlider({
  onChange,
  position,
  tier,
}: {
  onChange: (position: number) => void;
  position: number;
  tier: StageTier | null;
}) {
  const { t } = useI18n();
  const size = previewSizeAt(position);
  // Let go inside the resistance stretch and the thumb settles on the side the stage is showing.
  const settle = () => onChange(previewPositionForWidth(size.width));
  const label = t("chat.theme.customizer.viewportSize");
  const layoutName = tier ? t(`chat.theme.customizer.viewportTier.${tier}`) : t("chat.theme.customizer.viewportMobile");

  return (
    <div className="chat-theme-preview__size">
      <button
        aria-label={t("chat.theme.customizer.viewportMobile")}
        className="chat-theme-preview__size-end"
        onClick={() => onChange(previewPositionForWidth(390))}
        title={t("chat.theme.customizer.viewportMobile")}
        type="button"
      >
        <Smartphone aria-hidden size={13} />
      </button>
      <input
        aria-label={label}
        aria-valuetext={`${size.width} × ${size.height}`}
        className="chat-theme-preview__size-slider"
        max={PREVIEW_SLIDER_MAX}
        min={0}
        onBlur={settle}
        onChange={(event) => onChange(Number(event.target.value))}
        onKeyUp={settle}
        onPointerUp={settle}
        step={1}
        type="range"
        value={position}
      />
      <button
        aria-label={t("chat.theme.customizer.viewportDesktop")}
        className="chat-theme-preview__size-end"
        onClick={() => onChange(previewPositionForWidth(1280))}
        title={t("chat.theme.customizer.viewportDesktop")}
        type="button"
      >
        <Monitor aria-hidden size={13} />
      </button>
      <span className="chat-theme-preview__size-readout">
        {size.width} × {size.height} · {layoutName}
      </span>
    </div>
  );
}
