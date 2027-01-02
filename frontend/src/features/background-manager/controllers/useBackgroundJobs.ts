import { useCallback } from "react";
import type { QueryClient } from "@tanstack/react-query";

import { backgroundsQueryKey } from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import type { BackgroundJob } from "../backgroundContext";
import { backgroundKey } from "../backgroundUtils";

interface UseBackgroundJobsOptions {
  currentBackgroundName: string;
  currentDraft: Background;
  queryClient: QueryClient;
  selectedBackgroundKey: string;
}

/** What work on a group needs to know when it is started, and again when it is sent. */
export function useBackgroundJobs({
  currentBackgroundName,
  currentDraft,
  queryClient,
  selectedBackgroundKey,
}: UseBackgroundJobsOptions) {
  const captureJob = useCallback(
    (): BackgroundJob => ({ draft: currentDraft, key: selectedBackgroundKey, name: currentBackgroundName }),
    [currentBackgroundName, currentDraft, selectedBackgroundKey],
  );

  const listedBackground = useCallback(
    (key: string) =>
      queryClient.getQueryData<Background[]>(backgroundsQueryKey)?.find((item) => backgroundKey(item) === key),
    [queryClient],
  );

  const nameNow = useCallback(
    ({ key, name }: Pick<BackgroundJob, "key" | "name">) => listedBackground(key)?.name ?? name,
    [listedBackground],
  );

  const versionsBefore = useCallback(
    ({ draft: started, key }: Pick<BackgroundJob, "draft" | "key">) => {
      const listed = listedBackground(key) ?? started;
      return { former: [started, listed], listed };
    },
    [listedBackground],
  );

  return { captureJob, listedBackground, nameNow, versionsBefore };
}
