import type { MouseEvent } from "react";

import { startDesktopWindowAspectResize, type DesktopResizeCorner } from "../../../shared/desktop/desktopApi";
import { useOptionalI18n } from "../../../shared/i18n";
import { measureWindowChromeHeight } from "./windowChromeHeight";

export type SolidUiResizeCorner = "nw" | "ne" | "sw" | "se";

const cornerDirections: Record<SolidUiResizeCorner, DesktopResizeCorner> = {
  ne: "NorthEast",
  nw: "NorthWest",
  se: "SouthEast",
  sw: "SouthWest",
};

/**
 * Window-resize grips pinned to the corners of a solid stage element (dialog or input), so a
 * transparent standalone desktop window can be resized without hunting for its invisible edges.
 * CSS only shows them inside `.chat-stage-window[data-standalone-desktop="true"]`.
 */
export function SolidUiResizeGrips({ corners }: { corners: readonly SolidUiResizeCorner[] }) {
  const { t } = useOptionalI18n();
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
