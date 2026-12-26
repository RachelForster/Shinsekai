import { useCallback, useContext, useEffect, useState } from "react";
import { UNSAFE_NavigationContext, useSearchParams, type To } from "react-router-dom";

import { useDismissOnBack } from "../../../shared/hooks/useDismissOnBack";
import { MOBILE_CHARACTER_PARAM, MOBILE_CHARACTERS_PATH } from "../mobileCharacterRoute";

function characterOfAddress(to: To): string | null {
  const path = typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}`;
  const { pathname, searchParams } = new URL(path, "http://localhost");
  return pathname === MOBILE_CHARACTERS_PATH ? searchParams.get(MOBILE_CHARACTER_PARAM) : null;
}

/**
 * While `unsaved`, holds every way out of a character's screen until the user has agreed to it: links and buttons that
 * change the address, and the Android back button. Moving between the character's own tabs goes through.
 */
export function useLeaveQuestion(unsaved: boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const [params] = useSearchParams();
  const address = params.get(MOBILE_CHARACTER_PARAM);
  const [leave, setLeave] = useState<(() => void) | null>(null);

  const ask = useCallback((action: () => void) => setLeave(() => action), []);

  useEffect(() => {
    if (!unsaved) {
      return;
    }
    const { go, push, replace } = navigator;
    const hold =
      (navigate: typeof push): typeof push =>
      (to, state, options) => {
        const proceed = () => navigate.call(navigator, to, state, options);
        if (address !== null && characterOfAddress(to) === address) {
          proceed();
        } else {
          ask(proceed);
        }
      };
    navigator.go = (delta) => ask(() => go.call(navigator, delta));
    navigator.push = hold(push);
    navigator.replace = hold(replace);
    return () => {
      Object.assign(navigator, { go, push, replace });
    };
  }, [address, ask, navigator, unsaved]);

  useDismissOnBack(unsaved, () => ask(() => window.history.back()));

  return {
    ask,
    cancelLeave: () => setLeave(null),
    confirmLeave: () => {
      setLeave(null);
      leave?.();
    },
    leaving: leave !== null,
  };
}
