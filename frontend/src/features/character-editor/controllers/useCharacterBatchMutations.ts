import { useCallback, type MutableRefObject } from "react";
import type { QueryClient } from "@tanstack/react-query";

import { charactersQueryKey, deleteCharacter, exportCharacter } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { getCharacterDisplayName } from "../../../shared/playerCharacterOptions";
import { runBatchSequence, useBatchReport, type BatchRunControl } from "../../../shared/ui";
import { findCatalogCharacter } from "../characterCatalogCache";
import type { useCharacterCatalogMutations } from "./useCharacterCatalogMutations";

type CatalogOptions = Parameters<typeof useCharacterCatalogMutations>[0];

interface UseCharacterBatchMutationsOptions extends Pick<
  CatalogOptions,
  "beginCharacterJob" | "cancelAutoSaveRef" | "deletedCharacterKeysRef" | "restoreAutoSaveRef" | "whenSavesEnd"
> {
  batchDeleteInFlightRef: MutableRefObject<Promise<unknown> | null>;
  forgetCharacters: (isDeleted: (row: Character) => boolean, names: Iterable<string>) => void;
  /** A rename that is still being saved, with the name it ends with. */
  identityInFlightRef: MutableRefObject<Promise<
    { id?: string; name: string; originalName: string } | undefined
  > | null>;
  queryClient: QueryClient;
}

/** Deletes and exports several characters, one after the other. */
export function useCharacterBatchMutations({
  batchDeleteInFlightRef,
  beginCharacterJob,
  cancelAutoSaveRef,
  deletedCharacterKeysRef,
  forgetCharacters,
  identityInFlightRef,
  queryClient,
  restoreAutoSaveRef,
  whenSavesEnd,
}: UseCharacterBatchMutationsOptions) {
  const reportBatch = useBatchReport();
  const { t } = useI18n();

  const batchDeleteCharacters = useCallback(
    async (targets: Character[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      const identityResult = identityInFlightRef.current
        ? await identityInFlightRef.current.catch(() => undefined)
        : undefined;
      const runBatch = async () => {
        const latestCatalog = queryClient.getQueryData<Character[]>(charactersQueryKey) ?? [];
        const deletedNames = new Set<string>();
        const endDeleteJobs: (() => void)[] = [];
        const result = await runBatchSequence(
          targets,
          async (target) => {
            const renamedMatch =
              identityResult &&
              ((target.id && identityResult.id === target.id) || identityResult.originalName === target.name);
            const latest = target.id ? latestCatalog.find((item) => item.id === target.id) : undefined;
            const deleteName = (renamedMatch ? identityResult.name : undefined) ?? latest?.name ?? target.name;
            const targetKey = target.id || `name:${deleteName}`;
            deletedCharacterKeysRef.current.add(targetKey);
            deletedCharacterKeysRef.current.add(`name:${target.name}`);
            deletedCharacterKeysRef.current.add(`name:${deleteName}`);
            const endJob = beginCharacterJob(targetKey);
            try {
              await cancelAutoSaveRef.current(targetKey);
              await whenSavesEnd(targetKey);
              // A rename that was still running has given it another name.
              const currentName = findCatalogCharacter(queryClient, targetKey)?.name ?? deleteName;
              await (target.id ? deleteCharacter(currentName, target.id) : deleteCharacter(currentName));
              deletedNames.add(target.name);
              deletedNames.add(currentName);
              endDeleteJobs.push(endJob);
            } catch (error) {
              if (target.id) {
                deletedCharacterKeysRef.current.delete(target.id);
              }
              deletedCharacterKeysRef.current.delete(`name:${target.name}`);
              deletedCharacterKeysRef.current.delete(`name:${deleteName}`);
              restoreAutoSaveRef.current(targetKey);
              endJob();
              throw error;
            }
          },
          control,
        );
        const { succeeded } = result;
        if (succeeded.length > 0) {
          const gone = new Set(succeeded);
          const ids = new Set(succeeded.flatMap((item) => (item.id ? [item.id] : [])));
          forgetCharacters(
            (row) => (row.id ? ids.has(row.id) : gone.has(row) || deletedNames.has(row.name)),
            deletedNames,
          );
        } else {
          // The computer may have removed the entry before it met the error.
          void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
        }
        // Not before the characters are off the list: text that waits for these jobs would be saved to a listed one.
        endDeleteJobs.forEach((endJob) => endJob());
        reportBatch(result, {
          action: "delete",
          fallback: t("character.error.deleteFallback"),
          nameOf: getCharacterDisplayName,
        });
        return succeeded.map((item) => item.id || `name:${item.name}`);
      };
      const batchPromise = runBatch();
      batchDeleteInFlightRef.current = batchPromise;
      try {
        return await batchPromise;
      } finally {
        if (batchDeleteInFlightRef.current === batchPromise) {
          batchDeleteInFlightRef.current = null;
        }
      }
    },
    [
      batchDeleteInFlightRef,
      beginCharacterJob,
      cancelAutoSaveRef,
      deletedCharacterKeysRef,
      forgetCharacters,
      identityInFlightRef,
      queryClient,
      reportBatch,
      restoreAutoSaveRef,
      t,
      whenSavesEnd,
    ],
  );

  const batchExportCharacters = useCallback(
    async (targets: Character[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      let path: string | undefined;
      const result = await runBatchSequence(
        targets,
        async (target, index) => {
          path = await exportCharacter(target.name, { openFolder: index === targets.length - 1 });
        },
        control,
      );
      reportBatch(result, {
        action: "export",
        fallback: t("character.error.exportFallback"),
        nameOf: getCharacterDisplayName,
        path,
      });
      return result.succeeded.map((item) => item.id || `name:${item.name}`);
    },
    [reportBatch, t],
  );

  return { batchDeleteCharacters, batchExportCharacters };
}
