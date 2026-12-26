import {
  Children,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";

import { useDismissOnBack } from "../../../shared/hooks/useDismissOnBack";
import "./PhoneStageDrawer.css";

/** Two rows of four. */
const TILES_PER_ROW = 4;
const TILES_PER_PAGE = 2 * TILES_PER_ROW;
/** As long as the way out takes in PhoneStageDrawer.css. */
const LEAVE_MS = 200;

/** The drawer is not part of the line it stands under: a tap in it must not reach the stage. */
const stopAtDrawer = (event: SyntheticEvent) => event.stopPropagation();

const CONTROL_SELECTOR = "a, button, input, textarea, select, label, [role='button'], [role='link']";

/** `open`, held for the time the drawer needs to slide away. */
function useShown(open: boolean): boolean {
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setShown(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setShown(false), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return open || shown;
}

function pagesOf(tiles: ReactNode[]): ReactNode[][] {
  const pages: ReactNode[][] = [];
  for (let start = 0; start < tiles.length; start += TILES_PER_PAGE) {
    pages.push(tiles.slice(start, start + TILES_PER_PAGE));
  }
  return pages;
}

/**
 * The panel that opens below the composer, where the keyboard would be: the dock moves up onto it, and
 * what does not fit on one page is a swipe away. It belongs to the stage of its trigger (the live one or
 * the theme preview), so it takes that stage's colours and size.
 */
export function PhoneStageDrawer({
  children,
  label,
  onClose,
  open,
  triggerRef,
}: {
  /** The buttons, as `PhoneStageDrawerTile`s. */
  children: ReactNode;
  label: string;
  onClose: () => void;
  open: boolean;
  /** The button that opens and closes the drawer. */
  triggerRef: RefObject<HTMLElement | null>;
}) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const pagesRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState(0);
  const shown = useShown(open);
  useDismissOnBack(open, onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (open) {
      setStage(triggerRef.current?.closest<HTMLElement>(".chat-stage") ?? null);
      setPage(0);
      // Opened again while it was still sliding away: the pages are the ones from before.
      pagesRef.current?.scrollTo?.({ behavior: "instant", left: 0 });
    }
  }, [open, triggerRef]);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!open || !stage || !drawer) {
      return undefined;
    }
    const close = () => onCloseRef.current();
    // Takes the focus from the message field, so the keyboard makes room for the drawer.
    drawer.focus({ preventScroll: true });
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || drawer.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      close();
      // A tap on the scene or the line only puts the drawer away; a button still does what it says.
      if (!target.closest(CONTROL_SELECTOR)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if ((event.target as Element | null)?.closest?.(".input-layer__field")) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    stage.addEventListener("click", onClick, true);
    stage.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    // In a browser, going back changes the screen behind the drawer.
    window.addEventListener("popstate", close);
    return () => {
      stage.removeEventListener("click", onClick, true);
      stage.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", close);
      // A button that switched itself off has already lost the focus to the page.
      if (document.activeElement === document.body || drawer.contains(document.activeElement)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
  }, [open, stage, triggerRef]);

  if (!shown || !stage) {
    return null;
  }

  const tiles = Children.toArray(children);
  const pages = pagesOf(tiles);
  const turnTo = (index: number) => {
    const element = pagesRef.current;
    if (element) {
      element.scrollLeft = index * element.clientWidth;
    }
  };

  return createPortal(
    <section
      aria-hidden={open ? undefined : true}
      aria-label={label}
      className="phone-stage-drawer"
      data-chat-stage-hitbox="true"
      data-paged={pages.length > 1 ? "true" : undefined}
      data-rows={tiles.length > TILES_PER_ROW ? "2" : "1"}
      data-state={open ? "open" : "closing"}
      onClick={stopAtDrawer}
      onPointerDown={stopAtDrawer}
      ref={drawerRef}
      role="dialog"
      tabIndex={-1}
    >
      <div
        className="phone-stage-drawer__pages"
        onScroll={(event) => {
          const { clientWidth, scrollLeft } = event.currentTarget;
          setPage(clientWidth > 0 ? Math.round(scrollLeft / clientWidth) : 0);
        }}
        ref={pagesRef}
      >
        {pages.map((items, index) => (
          <div className="phone-stage-drawer__page" key={index}>
            {items}
          </div>
        ))}
      </div>
      {/* For a mouse, which cannot swipe; every button is also reached with the keyboard. */}
      {pages.length > 1 ? (
        <div aria-hidden className="phone-stage-drawer__dots" onClick={() => turnTo((page + 1) % pages.length)}>
          {pages.map((_, index) => (
            <span className="phone-stage-drawer__dot" data-current={index === page ? "true" : undefined} key={index} />
          ))}
        </div>
      ) : null}
    </section>,
    stage,
  );
}

export function PhoneStageDrawerTile({
  active,
  danger = false,
  disabled,
  icon,
  id,
  label,
  onClick,
}: {
  /** The thing this opens or switches is on right now. */
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  id?: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-pressed={active === undefined ? undefined : active}
      className="phone-stage-drawer__tile"
      data-active={active ? "true" : undefined}
      data-danger={danger ? "true" : undefined}
      data-tile-id={id}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <span aria-hidden className="phone-stage-drawer__tile-icon">
        {icon}
      </span>
      <span className="phone-stage-drawer__tile-label">{label}</span>
    </button>
  );
}
