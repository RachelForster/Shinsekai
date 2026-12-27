import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { backgroundsQueryKey, listBackgrounds } from "../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { resolveConversationTitle } from "../../entities/chat/conversationTitle";
import { chatQueryKey, conversationsQueryKey, launchChat } from "../../entities/chat/repository";
import {
  deleteNovelDocument,
  extractNovelCast,
  getNovelDocument,
  importNovelDocument,
  listNovelDocuments,
  novelDocumentsQueryKey,
  prepareNovelLaunchPayload,
} from "../../entities/novel/repository";
import { dialogFormatsQueryKey, listDialogFormats } from "../../entities/template/repository";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import type {
  ChatSnapshot,
  DialogOutputFormatId,
  MediaSelectionMode,
  NovelNameMode,
} from "../../shared/platform/types";
import type { ChatInitializationService } from "../chat-startup/useChatInitialization";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { useMobileAccessPreference } from "../mobile-access/useMobileAccessPreference";
import { candidatesToCastRows, rowsToCastBindings, type CastMappingRow } from "../novel-theater/CastMappingTable";
import { hasDuplicateCastTargets } from "../novel-theater/NovelNameModeField";

interface NovelChatDraftOptions {
  initializationService?: ChatInitializationService;
  onLaunched?: (snapshot: ChatSnapshot) => Promise<void> | void;
  onLaunchStarted?: () => void;
  /** Offers the imported book's name as the chat's title; asked only while the chat has none. */
  onTitleSuggest: (title: string) => void;
  title: string;
}

/** What a novel chat is made of before it starts: the document, the casting, the stage options, and the launch. */
export function useNovelChatDraft({
  initializationService,
  onLaunched,
  onLaunchStarted,
  onTitleSuggest,
  title,
}: NovelChatDraftOptions) {
  const { language, t } = useI18n();
  const queryClient = useQueryClient();
  const { updateRuntimeStatusFromSnapshot } = useChatLaunchGuard();
  const [mobileAccessEnabled] = useMobileAccessPreference();
  const [selectedDocId, setSelectedDocId] = useState("");
  const [castRows, setCastRows] = useState<CastMappingRow[]>([]);
  const [nameMode, setNameMode] = useState<NovelNameMode>("actor");
  const [startChapterIndex, setStartChapterIndex] = useState(0);
  const [backgroundName, setBackgroundName] = useState("");
  const [mediaSelectionMode, setMediaSelectionMode] = useState<MediaSelectionMode>("indexed");
  const [outputFormat, setOutputFormat] = useState<DialogOutputFormatId>("json_v1");
  const [errorText, setErrorText] = useState("");
  const [launching, setLaunching] = useState(false);
  // An import can outlive this screen: by then the title belongs to another chat, which the book must not name.
  const onScreen = useRef(false);
  useLayoutEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const documents = useQuery({ queryFn: listNovelDocuments, queryKey: novelDocumentsQueryKey });
  const characters = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const backgrounds = useQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey });
  const dialogFormats = useQuery({ queryFn: listDialogFormats, queryKey: [...dialogFormatsQueryKey, language] });
  const activeDocId = selectedDocId || documents.data?.[0]?.manifest.docId || "";
  const detail = useQuery({
    enabled: Boolean(activeDocId),
    queryFn: () => getNovelDocument(activeDocId),
    queryKey: [...novelDocumentsQueryKey, activeDocId],
  });
  const activeDocument = detail.data ?? documents.data?.find((item) => item.manifest.docId === activeDocId);
  const onError = (error: unknown) => setErrorText(formatPlatformError(error, t));

  const importDocument = useMutation({
    mutationFn: (file: File) => importNovelDocument(file),
    onError,
    onSuccess(imported) {
      setErrorText("");
      setSelectedDocId(imported.manifest.docId);
      setStartChapterIndex(0);
      setCastRows([]);
      if (onScreen.current && !title.trim()) onTitleSuggest(imported.manifest.title);
      queryClient.setQueryData([...novelDocumentsQueryKey, imported.manifest.docId], imported);
      void queryClient.invalidateQueries({ queryKey: novelDocumentsQueryKey });
    },
  });
  const deleteDocument = useMutation({
    mutationFn: (docId: string) => deleteNovelDocument(docId),
    onError,
    onSuccess(result) {
      setErrorText("");
      if (activeDocId === result.docId) {
        setSelectedDocId("");
        setCastRows([]);
      }
      void queryClient.invalidateQueries({ queryKey: novelDocumentsQueryKey });
    },
  });
  const extractCast = useMutation({
    mutationFn: (docId: string) => extractNovelCast(docId),
    onError,
    onSuccess(result, docId) {
      if (docId !== activeDocId) return; // another book was chosen meanwhile
      setErrorText("");
      setCastRows(candidatesToCastRows(result.characters));
    },
  });

  const boundCharacters = useMemo(
    () => [...new Set(castRows.map((row) => row.targetCharacter.trim()).filter(Boolean))].join(" · "),
    [castRows],
  );
  const hasDuplicateTargets = useMemo(() => hasDuplicateCastTargets(castRows), [castRows]);

  const launch = async () => {
    if (!activeDocId || launching) return;
    setErrorText("");
    setLaunching(true);
    try {
      const payload = await prepareNovelLaunchPayload({
        backgroundName,
        casting: rowsToCastBindings(castRows),
        conversationTitle: resolveConversationTitle(title) || undefined,
        docId: activeDocId,
        enableMobileAccess: mobileAccessEnabled,
        mediaSelectionMode,
        nameMode,
        outputFormat,
        startChapterIndex,
      });
      const finalPayload = { ...payload, enableMobileAccess: mobileAccessEnabled };
      const snapshot = initializationService
        ? await initializationService.runChatInitialization((options) => launchChat(finalPayload, options))
        : await launchChat(finalPayload);
      queryClient.setQueryData(chatQueryKey, snapshot);
      await updateRuntimeStatusFromSnapshot(snapshot);
      void queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
      if (onLaunched) await onLaunched(snapshot);
      else onLaunchStarted?.();
    } catch (error) {
      onError(error);
    } finally {
      setLaunching(false);
    }
  };

  return {
    activeChapters: activeDocument?.chapters ?? [],
    activeDocId,
    activeDocument,
    backgroundName,
    backgrounds: backgrounds.data ?? [],
    boundCharacters,
    castRows,
    characters: characters.data ?? [],
    /** Keeps the book shown as chosen, which until then may only be the first of the library. */
    confirmDocument: () => setSelectedDocId(activeDocId),
    deleteDocument,
    dialogFormats: dialogFormats.data,
    /** A book was chosen in this draft, not just offered. */
    documentChosen: Boolean(selectedDocId),
    documents,
    errorText,
    extractCast,
    hasDuplicateTargets,
    importDocument,
    launch,
    launching,
    mediaSelectionMode,
    nameMode,
    outputFormat,
    selectDocument: (docId: string) => {
      if (docId !== activeDocId) setCastRows([]); // the parts belong to the other book
      setSelectedDocId(docId);
      setStartChapterIndex(0);
    },
    setBackgroundName,
    setCastRows,
    setErrorText,
    setMediaSelectionMode,
    setNameMode,
    setOutputFormat,
    setStartChapterIndex,
    startChapterIndex,
  };
}
