import { useRef, type MouseEvent } from "react";

import { startDesktopWindowAspectResize, type DesktopResizeCorner } from "../../../shared/desktop/desktopApi";
import { useOptionalI18n } from "../../../shared/i18n";
import type { SolidUiResizeCorner } from "./resizeRimProximity";
import { useResizeRimLight } from "./useResizeRimLight";
import { measureWindowChromeHeight } from "./windowChromeHeight";

export type { SolidUiResizeCorner };

const cornerDirections: Record<SolidUiResizeCorner, DesktopResizeCorner> = {
  ne: "NorthEast",
  nw: "NorthWest",
  se: "SouthEast",
  sw: "SouthWest",
};

/**
 * Window-resize hitboxes and cursor-tracking border proximity rim light pinned to a solid stage
 * element (dialog or input), so a transparent standalone desktop window can be resized without
 * hunting for its invisible edges. Both CSS and pointer tracking activate only inside
 * `.chat-stage-window[data-standalone-desktop="true"] .chat-stage[data-background="transparent"]`.
 */
export function SolidUiResizeGrips({ corners }: { corners: readonly SolidUiResizeCorner[] }) {
  const { t } = useOptionalI18n();
  const rimRef = useRef<HTMLSpanElement | null>(null);
  useResizeRimLight(rimRef, corners);

  const handleMouseDown = (corner: SolidUiResizeCorner) => (event: MouseEvent<HTMLSpanElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void startDesktopWindowAspectResize(cornerDirections[corner], measureWindowChromeHeight(event.currentTarget)).catch(
      (error) => {
        console.error("Desktop chat window resize failed", error);
      },
    );
  };
  return (
    <>
      <span aria-hidden className="solid-ui-resize-rim" ref={rimRef} />
      {corners.map((corner) => (
        <span
          aria-hidden
          className={`solid-ui-resize-grip solid-ui-resize-grip--${corner}`}
          data-chat-stage-hitbox="true"
          key={corner}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={handleMouseDown(corner)}
          title={t("chat.resizeGrip.title")}
        />
      ))}
    </>
  );
}
