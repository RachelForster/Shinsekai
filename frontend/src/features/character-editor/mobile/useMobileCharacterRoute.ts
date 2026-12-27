import { useCallback, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import type { Character } from "../../../entities/config/types";
import type { CharacterPageContext } from "../characterContext";
import {
  MOBILE_CHARACTER_PARAM,
  MOBILE_CHARACTER_TAB_PARAM,
  MOBILE_CHARACTERS_PATH,
  MOBILE_NEW_CHARACTER_VALUE,
  findMobileRouteCharacter,
  mobileCharacterPath,
  mobileCharacterRouteValue,
} from "../mobileCharacterRoute";
import { normalizeCharacterMobileTab, type CharacterMobileTab } from "./characterMobileTabs";

export type MobileCharacterScreen =
  | { kind: "list" }
  | { kind: "create" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "missing" }
  | { kind: "detail"; character: Character };

function sameCharacter(left: Character | undefined, right: Character | undefined): boolean {
  if (!left || !right) {
    return false;
  }
  return left.id && right.id ? left.id === right.id : left.name === right.name;
}

/**
 * Keeps the phone's address and the page's own selection in step: the address says which screen shows
 * (the list, one character, or a new one), and follows the page when it creates, renames or deletes.
 */
export function useMobileCharacterRoute(ctx: CharacterPageContext) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const value = params.get(MOBILE_CHARACTER_PARAM);
  const tab = normalizeCharacterMobileTab(params.get(MOBILE_CHARACTER_TAB_PARAM));
  const target = value ? findMobileRouteCharacter(ctx.data, value) : undefined;

  /** Whether the page and the address have met yet; until then the page may already be in use without one. */
  const metRef = useRef(false);
  /** The address value the page's selection was last brought in line with. */
  const syncedValueRef = useRef<string | null | undefined>(undefined);
  /** A character that has been open under the current address value. */
  const openedRef = useRef<{ hadId: boolean; value: string } | null>(null);
  /** The address value whose character is on screen with its own fields. */
  const shownValueRef = useRef<string | null>(null);
  /** The name the open character takes if its pending rename is confirmed. */
  const renameCandidateRef = useRef("");
  const leavingValueRef = useRef<string | null>(null);
  const createPhaseRef = useRef<"idle" | "starting" | "creating" | "created">("idle");
  /** The character that the page has just made out of the new-character form. */
  const created =
    (createPhaseRef.current === "creating" || createPhaseRef.current === "created") &&
    !ctx.isCreating &&
    ctx.selected?.name === ctx.selectedName
      ? ctx.selected
      : undefined;

  // Until the page has switched to the character, its fields still belong to the previous one.
  const ready =
    Boolean(target) &&
    !ctx.isCreating &&
    sameCharacter(target, ctx.selected) &&
    (!target?.id || ctx.draft.id === target.id);

  // The page came over from the desktop layout, which keeps no address: what is open there stays open here.
  const adoptsForm = !metRef.current && ctx.isCreating && value !== MOBILE_NEW_CHARACTER_VALUE;

  useEffect(() => {
    const firstMeeting = !metRef.current;
    metRef.current = true;
    if (firstMeeting && ctx.isCreating && value !== MOBILE_NEW_CHARACTER_VALUE) {
      syncedValueRef.current = value;
      navigate(mobileCharacterPath(MOBILE_NEW_CHARACTER_VALUE), { replace: true });
      return;
    }
    if (firstMeeting && !ctx.isCreating && value === MOBILE_NEW_CHARACTER_VALUE && ctx.selectedName) {
      // The form of this address was saved or cancelled over there.
      syncedValueRef.current = value;
      navigate(
        ctx.selected ? mobileCharacterPath(mobileCharacterRouteValue(ctx.selected), tab) : MOBILE_CHARACTERS_PATH,
        { replace: true },
      );
      return;
    }

    if (syncedValueRef.current !== value) {
      if (value === null) {
        if (ctx.isCreating) {
          ctx.cancelCreatingCharacter();
        }
      } else if (value === MOBILE_NEW_CHARACTER_VALUE) {
        if (!ctx.isCreating) {
          ctx.startCreatingCharacter();
        }
        createPhaseRef.current = ctx.isCreating ? "creating" : "starting";
      } else if (target) {
        if (ctx.isCreating || !sameCharacter(target, ctx.selected)) {
          ctx.selectExistingCharacter(target.name);
        }
      } else if (ctx.isLoading || ctx.loadError) {
        return;
      }
      if (value !== MOBILE_NEW_CHARACTER_VALUE) {
        createPhaseRef.current = "idle";
      }
      openedRef.current = null;
      shownValueRef.current = null;
      leavingValueRef.current = null;
      syncedValueRef.current = value;
      return;
    }

    if (value === null) {
      return;
    }

    if (value === MOBILE_NEW_CHARACTER_VALUE) {
      if (createPhaseRef.current === "starting" && ctx.isCreating) {
        createPhaseRef.current = "creating";
      } else if (createPhaseRef.current === "creating" && created) {
        // The page has saved the new character: its own address replaces the one of the empty form.
        createPhaseRef.current = "created";
        navigate(mobileCharacterPath(mobileCharacterRouteValue(created), tab), { replace: true });
      }
      return;
    }

    if (target) {
      openedRef.current = { hadId: Boolean(target.id), value };
      if (sameCharacter(target, ctx.selected)) {
        renameCandidateRef.current = ctx.draft.name;
        if (ready) {
          shownValueRef.current = value;
        }
      }
      return;
    }

    if (openedRef.current?.value === value && leavingValueRef.current !== value) {
      // The open character is no longer listed under this value: it was deleted, or renamed while it had no id.
      leavingValueRef.current = value;
      const renamed = openedRef.current.hadId
        ? undefined
        : ctx.data.find((item) => item.name === renameCandidateRef.current);
      navigate(renamed ? mobileCharacterPath(mobileCharacterRouteValue(renamed), tab) : MOBILE_CHARACTERS_PATH, {
        replace: true,
      });
    }
  });

  // The address names a character the page has drifted away from: bring the page back to it.
  const strayed = Boolean(target) && !ctx.isCreating && !sameCharacter(target, ctx.selected);
  const targetName = target?.name;
  const selectRef = useRef(ctx.selectExistingCharacter);
  selectRef.current = ctx.selectExistingCharacter;
  useEffect(() => {
    if (!strayed || !targetName) {
      return;
    }
    const timer = window.setTimeout(() => selectRef.current(targetName), 600);
    return () => window.clearTimeout(timer);
  }, [strayed, targetName]);

  const openCharacter = useCallback(
    (character: Character) => navigate(mobileCharacterPath(mobileCharacterRouteValue(character))),
    [navigate],
  );
  const openNewCharacter = useCallback(() => navigate(mobileCharacterPath(MOBILE_NEW_CHARACTER_VALUE)), [navigate]);
  /** Leaves an address that shows nothing, so that Back does not return to it. */
  const openList = useCallback(() => navigate(MOBILE_CHARACTERS_PATH, { replace: true }), [navigate]);
  const selectTab = useCallback(
    (next: CharacterMobileTab) => {
      if (value !== null) {
        navigate(mobileCharacterPath(value, next), { replace: true });
      }
    },
    [navigate, value],
  );

  let screen: MobileCharacterScreen;
  if (adoptsForm) {
    screen = { kind: "create" };
  } else if (value === null) {
    screen = { kind: "list" };
  } else if (value === MOBILE_NEW_CHARACTER_VALUE) {
    if (created) {
      screen = { kind: "detail", character: created };
    } else {
      screen = ctx.inCreateMode || createPhaseRef.current !== "idle" ? { kind: "create" } : { kind: "loading" };
    }
  } else if (target) {
    // A rename leaves the page without a selection for a moment; the open character stays on screen through it.
    const held = !ctx.isCreating && !ctx.selected && shownValueRef.current === value;
    screen = ready || held ? { kind: "detail", character: target } : { kind: "loading" };
  } else if (ctx.isLoading || leavingValueRef.current === value || openedRef.current?.value === value) {
    screen = { kind: "loading" };
  } else if (ctx.loadError) {
    screen = { kind: "failed" };
  } else {
    screen = { kind: "missing" };
  }

  return { openCharacter, openList, openNewCharacter, screen, selectTab, tab };
}
