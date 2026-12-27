import { type RefObject, useEffect } from "react";

/** The query value that names the section a link wants to land on, as in `/settings/api?section=api-tts`. */
export const PAGE_SECTION_PARAM = "section";

const GIVE_UP_AFTER_MS = 8000;

/**
 * Brings the section named in the URL to the top of the routed page. The page may still be loading
 * when the link is followed, so this waits for the section to be drawn, and gives up quietly if it never is.
 */
export function useSectionParamScroll(outletRef: RefObject<HTMLElement>, sectionId: string | null, routeKey: string) {
  useEffect(() => {
    const outlet = outletRef.current;
    if (!sectionId || !outlet) {
      return;
    }

    const reveal = () => {
      const target = document.getElementById(sectionId);
      if (!target || !outlet.contains(target)) {
        return false;
      }
      if (target instanceof HTMLDetailsElement) {
        target.open = true;
      }
      const top = outlet.scrollTop + target.getBoundingClientRect().top - outlet.getBoundingClientRect().top;
      outlet.scrollTo({ top: Math.max(0, top - 12) });
      return true;
    };

    if (reveal()) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (reveal()) {
        stop();
      }
    });
    const timer = window.setTimeout(() => stop(), GIVE_UP_AFTER_MS);
    function stop() {
      observer.disconnect();
      window.clearTimeout(timer);
    }
    observer.observe(outlet, { childList: true, subtree: true });
    return stop;
  }, [outletRef, routeKey, sectionId]);
}
