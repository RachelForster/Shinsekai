import { Monitor, Smartphone } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import type { StageTier } from "../../stageTier";
import {
  PREVIEW_DEFAULT_DESKTOP_STOP,
  PREVIEW_DEFAULT_PHONE_STOP,
  PREVIEW_VIEWPORT_STOPS,
  previewSizeAt,
} from "./previewViewportSize";

/** The preview's size: a slider that steps through common screen and window sizes. */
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
  const layoutName = tier ? t(`chat.theme.customizer.viewportTier.${tier}`) : t("chat.theme.customizer.viewportMobile");

  return (
    <div className="chat-theme-preview__size">
      <button
        aria-label={t("chat.theme.customizer.viewportMobile")}
        className="chat-theme-preview__size-end"
        onClick={() => onChange(PREVIEW_DEFAULT_PHONE_STOP)}
        title={t("chat.theme.customizer.viewportMobile")}
        type="button"
      >
        <Smartphone aria-hidden size={14} />
      </button>
      <input
        aria-label={t("chat.theme.customizer.viewportSize")}
        aria-valuetext={`${size.width} × ${size.height} (${size.ratio})`}
        className="chat-theme-preview__size-slider"
        max={PREVIEW_VIEWPORT_STOPS.length - 1}
        min={0}
        onChange={(event) => onChange(Number(event.target.value))}
        step={1}
        type="range"
        value={position}
      />
      <button
        aria-label={t("chat.theme.customizer.viewportDesktop")}
        className="chat-theme-preview__size-end"
        onClick={() => onChange(PREVIEW_DEFAULT_DESKTOP_STOP)}
        title={t("chat.theme.customizer.viewportDesktop")}
        type="button"
      >
        <Monitor aria-hidden size={14} />
      </button>
      <span className="chat-theme-preview__size-readout">
        <strong>
          {size.width} × {size.height}
        </strong>
        <span>
          {size.ratio} · {layoutName}
        </span>
      </span>
    </div>
  );
}
