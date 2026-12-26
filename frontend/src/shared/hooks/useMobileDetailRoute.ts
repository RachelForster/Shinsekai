import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

/** On the phone, a page with this in its query shows one item; without it, the list of items. */
export const MOBILE_DETAIL_PARAM = "open";

interface DetailLocationState {
  /** The list is the entry right before this one in the history. */
  openedFromList?: boolean;
}

/**
 * Splits a phone page into a list screen and a detail screen, with the choice kept in the URL
 * so the phone's back button returns to the list. Call it only from a phone-only view, inside the router.
 *
 * `leaveSignal` sends the detail screen back to the list each time it changes (after a delete is confirmed, say).
 */
export function useMobileDetailRoute(leaveSignal = 0) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const openedFromList = Boolean((location.state as DetailLocationState | null)?.openedFromList);
  const detailOpen = params.has(MOBILE_DETAIL_PARAM);

  const openDetail = useCallback(
    () =>
      navigate(`${pathname}?${MOBILE_DETAIL_PARAM}=1`, {
        state: { openedFromList: true } satisfies DetailLocationState,
      }),
    [navigate, pathname],
  );
  const closeDetail = useCallback(() => {
    if (openedFromList) {
      navigate(-1);
    } else {
      navigate(pathname, { replace: true });
    }
  }, [navigate, openedFromList, pathname]);

  const seenSignalRef = useRef(leaveSignal);
  useEffect(() => {
    if (seenSignalRef.current === leaveSignal) {
      return;
    }
    seenSignalRef.current = leaveSignal;
    if (detailOpen) {
      closeDetail();
    }
  }, [closeDetail, detailOpen, leaveSignal]);

  const wasDetailOpenRef = useRef(detailOpen);
  const [leftDetailCount, setLeftDetailCount] = useState(0);
  useEffect(() => {
    if (wasDetailOpenRef.current && !detailOpen) {
      setLeftDetailCount((count) => count + 1);
    }
    wasDetailOpenRef.current = detailOpen;
  }, [detailOpen]);

  return {
    closeDetail,
    detailOpen,
    /** Goes up by one each time the detail screen is left; watch it to drop unsaved work. */
    leftDetailCount,
    openDetail,
  };
}
