import {
  useEffect,
  useRef,
  type MouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CirclePlus, CircleX } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { PluginActionRunContext } from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import type { MobileDialogControlItem } from "./DialogStageMobileControls";
import { buildPhoneMoreItems, buildPhoneRowItems, type DialogStagePhoneBar } from "./DialogStagePhoneBar";
import { PhoneStageMoreDrawer } from "./PhoneStageMoreDrawer";
import "./PhoneStageControls.css";

const stopClick = (event: MouseEvent<HTMLDivElement>) => event.stopPropagation();
const stopPointer = (event: ReactPointerEvent<HTMLDivElement>) => event.stopPropagation();

/**
 * The stage toolbar on a phone: a row of plain icons under the input, and the one drawer that
 * holds everything else. The pages it opens come in as children.
 */
export function PhoneStageControls({
  barSlot,
  children,
  controls,
  levelOpen,
  moreOpen,
  onCloseMore,
  onOpenPluginPage,
  onToggleLevel,
  onToggleMore,
  phoneBar,
  pluginContext,
  rootRef,
}: {
  /** The composer's slot for the row; without one (no input on the stage) the row stays in place. */
  barSlot: HTMLElement | null;
  children: ReactNode;
  controls: Partial<Record<string, MobileDialogControlItem>>;
  levelOpen: boolean;
  moreOpen: boolean;
  onCloseMore: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  onToggleLevel: () => void;
  onToggleMore: () => void;
  phoneBar: DialogStagePhoneBar;
  pluginContext: PluginActionRunContext;
  rootRef: MutableRefObject<HTMLDivElement | null>;
}) {
  const { t } = useI18n();
  const composer = Boolean(barSlot);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const closeMoreRef = useRef(onCloseMore);
  useEffect(() => {
    closeMoreRef.current = onCloseMore;
  });
  // A phone turned on its side gets the wide layout, whose menu must not open in the drawer's place.
  useEffect(() => () => closeMoreRef.current(), []);

  const row = (
    <div
      className="phone-stage-controls"
      data-chat-stage-hitbox="true"
      onClick={stopClick}
      onPointerDown={stopPointer}
      ref={rootRef}
    >
      <div aria-label={t("chat.actionBar.title")} className="phone-stage-controls__row" role="toolbar">
        {buildPhoneRowItems(controls, phoneBar, { composer, t }).map((item) => (
          <button
            aria-label={item.label}
            aria-pressed={item.active}
            className="phone-stage-controls__button"
            data-active={item.active ? "true" : undefined}
            data-control-id={item.id}
            disabled={item.disabled}
            key={item.id}
            onClick={item.onClick}
            title={item.label}
            type="button"
          >
            {item.icon}
          </button>
        ))}
        <button
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          aria-label={t("chat.mobile.more")}
          className="phone-stage-controls__button"
          onClick={onToggleMore}
          ref={moreRef}
          title={t("chat.mobile.more")}
          type="button"
        >
          {moreOpen ? <CircleX aria-hidden /> : <CirclePlus aria-hidden />}
        </button>
      </div>
      {children}
    </div>
  );
  return (
    <>
      {barSlot ? createPortal(row, barSlot) : row}
      <PhoneStageMoreDrawer
        items={buildPhoneMoreItems(controls, phoneBar, { composer, levelOpen, onToggleLevel, t })}
        onClose={onCloseMore}
        onEndChat={controls.close?.onClick}
        onOpenPluginPage={onOpenPluginPage}
        open={moreOpen}
        pluginContext={pluginContext}
        triggerRef={moreRef}
      />
    </>
  );
}
