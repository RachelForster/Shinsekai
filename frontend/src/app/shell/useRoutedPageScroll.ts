import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

export interface RoutedScreen {
  /** Names one screen: list and detail of the same page, and each step of a flow, are different screens. */
  key: string;
  pathname: string;
  /** Path of the screen this one leads back to; none for a list or a tab's first screen. */
  parentPathname?: string;
}

function scrollToTop(outlet: HTMLElement) {
  outlet.scrollTop = 0;
  outlet.scrollLeft = 0;
}

/**
 * Opens every page at its top. On the phone, where a list and its items share one page and one scroll area,
 * each screen counts as a page, and going back from an item returns to the place in the list it was opened from.
 */
export function useRoutedPageScroll(outletRef: RefObject<HTMLElement>, screen: RoutedScreen, isPhone: boolean) {
  const { key, parentPathname, pathname } = screen;
  const shownRef = useRef(screen);
  const listPositionsRef = useRef(new Map<string, number>());

  useEffect(() => {
    if (!isPhone && outletRef.current) {
      scrollToTop(outletRef.current);
    }
    // Only a new path is a new page on a wide screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    const outlet = outletRef.current;
    if (!isPhone || !outlet) {
      return;
    }
    // Read while scrolling: once the next screen is drawn, a shorter one has already cut the position off.
    const remember = () => {
      const shown = shownRef.current;
      if (!shown.parentPathname) {
        listPositionsRef.current.set(shown.pathname, outlet.scrollTop);
      }
    };
    outlet.addEventListener("scroll", remember, { passive: true });
    return () => outlet.removeEventListener("scroll", remember);
  }, [isPhone, outletRef]);

  useLayoutEffect(() => {
    const outlet = outletRef.current;
    const previous = shownRef.current;
    shownRef.current = { key, parentPathname, pathname };
    if (!isPhone || !outlet || previous.key === key) {
      return;
    }
    const returning = !parentPathname && previous.parentPathname === pathname;
    scrollToTop(outlet);
    if (returning) {
      outlet.scrollTop = listPositionsRef.current.get(pathname) ?? 0;
    } else if (!parentPathname) {
      listPositionsRef.current.delete(pathname);
    }
  }, [isPhone, key, outletRef, parentPathname, pathname]);
}
