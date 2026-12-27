import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

interface VisitedScreen {
  /** Whether the screen has a back arrow of its own. */
  isDetail: boolean;
  pathname: string;
}

/** The router numbers its history entries. A router that keeps its history in memory has no number. */
function currentHistoryIndex(): number | null {
  const index = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof index === "number" ? index : null;
}

/**
 * What the title bar's back arrow does.
 * When the parent screen is already behind this one it returns there, so the phone's own back button does not
 * reopen the screen just left. Otherwise (opened from a link, or after a reload) the parent takes this screen's place.
 */
export function useMobileBackNavigation(backTo: string | undefined) {
  const { key, pathname } = useLocation();
  const navigate = useNavigate();
  const visitedRef = useRef(new Map<number, VisitedScreen>());
  const isDetail = Boolean(backTo);

  useEffect(() => {
    const index = currentHistoryIndex();
    if (index !== null) {
      visitedRef.current.set(index, { isDetail, pathname });
    }
  }, [isDetail, key, pathname]);

  return useCallback(() => {
    if (!backTo) {
      return;
    }
    const parentPathname = backTo.split("?")[0];
    const index = currentHistoryIndex();
    if (index !== null) {
      for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
        const screen = visitedRef.current.get(earlier);
        if (screen && !screen.isDetail && screen.pathname === parentPathname) {
          navigate(earlier - index);
          return;
        }
        if (!screen?.isDetail) {
          break;
        }
      }
    }
    navigate(backTo, { replace: true });
  }, [backTo, navigate]);
}
