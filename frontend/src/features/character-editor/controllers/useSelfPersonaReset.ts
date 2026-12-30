import { useCallback, useState, type MutableRefObject } from "react";
import { useMutation } from "@tanstack/react-query";

import { resetSelfPersona } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { useToast, withSectionBusy, type SectionBusyLease } from "../../../shared/ui";
import { characterKey } from "../characterSelection";

interface UseSelfPersonaResetOptions {
  beginSectionBusy: (sectionId: string) => SectionBusyLease;
  /** Whether an upload or another change to a character is still running. */
  busy: boolean;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  onReset: (character: Character, formerName: string) => void;
  selected: Character | undefined;
  whenSavesEnd: (key: string) => Promise<void>;
}

/** Asks before putting the built-in persona back to its preset, then shows the result. */
export function useSelfPersonaReset({
  beginSectionBusy,
  busy,
  discardAutoSaveRef,
  onReset,
  selected,
  whenSavesEnd,
}: UseSelfPersonaResetOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const mutation = useMutation(
    withSectionBusy(beginSectionBusy, "character-self-persona", {
      mutationFn: async ({ sourceKey }: { formerName: string; sourceKey: string }) => {
        await discardAutoSaveRef.current(sourceKey);
        await whenSavesEnd(sourceKey);
        return resetSelfPersona();
      },
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.selfPersona.resetFailed"),
        });
      },
      onSuccess({ character, filesRemain }, { formerName }) {
        onReset(character, formerName);
        setOpen(false);
        showToast({
          kind: filesRemain ? "info" : "success",
          ...(filesRemain ? { message: t("character.selfPersona.resetFilesRemain") } : {}),
          title: t("character.selfPersona.resetDone"),
        });
      },
    }),
  );

  const request = useCallback(() => setOpen(true), []);
  const cancel = useCallback(() => setOpen(false), []);
  // A running upload would write its files back into the persona after the reset.
  const confirm = () => {
    if (!busy && selected) mutation.mutate({ formerName: selected.name, sourceKey: characterKey(selected) });
  };
  return { cancel, confirm, open, pending: busy || mutation.isPending, request };
}
