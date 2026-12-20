import { useCallback, useState, type MutableRefObject } from "react";
import { useMutation } from "@tanstack/react-query";

import { resetSelfPersona } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { useToast } from "../../../shared/ui";

interface UseSelfPersonaResetOptions {
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  onReset: (character: Character, formerName: string) => void;
  selected: Character | undefined;
}

/** Asks before putting the built-in persona back to its preset, then shows the result. */
export function useSelfPersonaReset({ discardAutoSaveRef, onReset, selected }: UseSelfPersonaResetOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const formerName = selected?.name ?? "";

  const mutation = useMutation({
    mutationFn: async () => {
      await discardAutoSaveRef.current(selected?.id || `name:${formerName}`);
      return resetSelfPersona();
    },
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("character.selfPersona.resetFailed"),
      });
    },
    onSuccess({ character, filesRemain }) {
      onReset(character, formerName);
      setOpen(false);
      showToast({
        kind: filesRemain ? "info" : "success",
        ...(filesRemain ? { message: t("character.selfPersona.resetFilesRemain") } : {}),
        title: t("character.selfPersona.resetDone"),
      });
    },
  });

  const request = useCallback(() => setOpen(true), []);
  const cancel = useCallback(() => setOpen(false), []);
  return { cancel, confirm: () => mutation.mutate(), open, pending: mutation.isPending, request };
}
