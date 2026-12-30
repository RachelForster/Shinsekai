import { useMutation, useQueryClient } from "@tanstack/react-query";

import { charactersQueryKey, importCharacters } from "../../entities/character/repository";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import type { Character } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";

export const CHARACTER_FILE_TYPES = ".char,.cha,.png,.json,.charx";

/** Brings character files in and says how it went. */
export function useCharacterImport(onImported?: (characters: Character[]) => void) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  return useMutation({
    mutationFn: (files: File[]) => importCharacters(files),
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("onboarding.toastFailed"),
      });
    },
    async onSuccess(imported) {
      showToast({
        kind: "success",
        message: t("onboarding.characters.importedCount", { count: imported.length }),
        title: t("onboarding.characters.imported"),
      });
      await queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      onImported?.(imported);
    },
  });
}
