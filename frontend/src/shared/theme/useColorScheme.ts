import { useSyncExternalStore } from "react";

import { readColorScheme, readColorSchemeChoice, subscribeColorScheme } from "./colorScheme";

/** The picked colour scheme, kept up to date when it is changed elsewhere. */
export function useColorSchemeChoice() {
  return useSyncExternalStore(subscribeColorScheme, readColorSchemeChoice);
}

/** The colour scheme on screen, whoever chose it. */
export function useColorScheme() {
  return useSyncExternalStore(subscribeColorScheme, readColorScheme);
}
