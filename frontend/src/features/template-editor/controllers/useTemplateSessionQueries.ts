import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { backgroundsQueryKey, listBackgrounds } from "../../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import { conversationsQueryKey, getConversationSession } from "../../../entities/chat/repository";
import { configQueryKey, getAppConfig } from "../../../entities/config/repository";
import { effectsQueryKey, listEffects } from "../../../entities/effect/repository";
import {
  dialogFormatsQueryKey,
  getTemplateSession,
  getUserPromptPresets,
  listDialogFormats,
  listTemplates,
  templatesQueryKey,
  userPromptPresetsQueryKey,
} from "../../../entities/template/repository";
import { FALLBACK_DIALOG_FORMATS } from "../templateFlow";
import { normalizeUserPromptPresetLibrary } from "../userPromptPresets";

export function useTemplateSessionQueries({ conversationId, language }: { conversationId?: string; language: string }) {
  const dialogFormatsQuery = useQuery({
    queryFn: listDialogFormats,
    queryKey: [...dialogFormatsQueryKey, language],
  });
  const templatesQuery = useQuery({ queryFn: listTemplates, queryKey: templatesQueryKey });
  const presetsQuery = useQuery({ queryFn: getUserPromptPresets, queryKey: userPromptPresetsQueryKey });
  const sessionQuery = useQuery({
    queryFn: () => (conversationId ? getConversationSession(conversationId) : getTemplateSession()),
    queryKey: conversationId
      ? [...conversationsQueryKey, conversationId, "settings"]
      : [...templatesQueryKey, "session"],
  });
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const backgroundsQuery = useQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey });
  const effectsQuery = useQuery({ queryFn: listEffects, queryKey: effectsQueryKey });

  const templates = templatesQuery.data ?? [];
  const dialogFormatsLoaded = Boolean(dialogFormatsQuery.data?.length);
  const dialogFormats = dialogFormatsLoaded ? dialogFormatsQuery.data! : FALLBACK_DIALOG_FORMATS;
  const presetsLibrary = useMemo(() => normalizeUserPromptPresetLibrary(presetsQuery.data), [presetsQuery.data]);
  const failedQueryRaw = [
    templatesQuery,
    presetsQuery,
    sessionQuery,
    configQuery,
    charactersQuery,
    backgroundsQuery,
    effectsQuery,
  ].find((query) => query.isError);
  const failedQuery = failedQueryRaw
    ? { error: failedQueryRaw.error as unknown, refetch: () => failedQueryRaw.refetch() as Promise<unknown> }
    : undefined;

  return {
    appConfig: configQuery.data,
    backgrounds: backgroundsQuery.data ?? [],
    backgroundsLoaded: backgroundsQuery.isSuccess,
    backgroundsPending: backgroundsQuery.isPending,
    /** Until every list is here, a restored choice cannot be told apart from a missing one. */
    catalogsReady:
      dialogFormatsLoaded &&
      [templatesQuery, presetsQuery, charactersQuery, backgroundsQuery, effectsQuery].every((query) => query.isSuccess),
    characters: charactersQuery.data ?? [],
    dialogFormats,
    dialogFormatsLoaded,
    dialogFormatsPending: dialogFormatsQuery.isPending,
    effects: Array.isArray(effectsQuery.data) ? effectsQuery.data : [],
    failedQuery,
    isLoading: templatesQuery.isLoading,
    launchSession: sessionQuery.data,
    presetsError: presetsQuery.error as unknown,
    presetsIsError: presetsQuery.isError,
    presetsLibrary,
    presetsLibraryReady: presetsQuery.isSuccess,
    presetsPending: presetsQuery.isPending,
    presetsSuccess: presetsQuery.isSuccess,
    refetchPresets: () => presetsQuery.refetch() as Promise<unknown>,
    sessionFetched: sessionQuery.isFetched,
    templates,
    templatesPending: templatesQuery.isPending,
  };
}
