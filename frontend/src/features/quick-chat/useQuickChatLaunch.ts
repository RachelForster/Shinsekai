import { useQueryClient } from "@tanstack/react-query";

import { backgroundsQueryKey, listBackgrounds } from "../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { resolveConversationTitle } from "../../entities/chat/conversationTitle";
import {
  chatQueryKey,
  conversationsQueryKey,
  getChatRuntimeStatus,
  launchChat,
  sendChatCommand,
} from "../../entities/chat/repository";
import { configQueryKey, getAppConfig } from "../../entities/config/repository";
import {
  dialogFormatsQueryKey,
  generateTemplate,
  getTemplateSession,
  listDialogFormats,
  listTemplates,
  saveTemplateLaunch,
  templatesQueryKey,
} from "../../entities/template/repository";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import type { ChatSnapshot, TaskProgressOptions, TemplateLaunchSession } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";
import type { ChatInitializationService } from "../chat-startup/useChatInitialization";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { useMissingRuntimeDependency } from "../chat-startup/useMissingRuntimeDependency";
import { useMobileAccessPreference } from "../mobile-access/useMobileAccessPreference";
import { previousPlayer } from "../template-editor/controllers/playerPreference";
import {
  buildChatLaunchPayload,
  synchronizeChatLaunchPayloadWithSession,
  synchronizeTemplateLaunchSessionWithSnapshot,
} from "../template-editor/templateFlow";
import { planQuickChat } from "./quickChatSession";

interface UseQuickChatLaunchOptions {
  initialization: ChatInitializationService;
  /** The chat runs and has the first sentence; its window is not open yet. */
  onStarted?: (snapshot: ChatSnapshot) => void;
  openChat: (snapshot: ChatSnapshot) => Promise<void>;
}

/** Starts a chat with one character and says the first sentence in it. */
export function useQuickChatLaunch({ initialization, onStarted, openChat }: UseQuickChatLaunchOptions) {
  const client = useQueryClient();
  const { language, t } = useI18n();
  const { showToast } = useToast();
  const [mobileAccessEnabled] = useMobileAccessPreference();
  const { refreshRuntimeStatus, runtimeLaunchDisabled, updateRuntimeStatusFromSnapshot } = useChatLaunchGuard();
  const offerMissingDependency = useMissingRuntimeDependency();
  const { initializationPending, runChatInitialization } = initialization;

  const launch = async (characterName: string, options: TaskProgressOptions<ChatSnapshot>) => {
    if ((await getChatRuntimeStatus()).state !== "idle") {
      throw new Error(t("quickChat.busy"));
    }
    const sessionQueryKey = [...templatesQueryKey, "session"];
    const [lastSession, characters, backgrounds, templates, dialogFormats, appConfig] = await Promise.all([
      client.fetchQuery({ queryFn: getTemplateSession, queryKey: sessionQueryKey }),
      client.fetchQuery({ queryFn: listCharacters, queryKey: charactersQueryKey }),
      client.fetchQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey }),
      client.fetchQuery({ queryFn: listTemplates, queryKey: templatesQueryKey }),
      client.fetchQuery({ queryFn: listDialogFormats, queryKey: [...dialogFormatsQueryKey, language] }),
      // A chat changes the voice language from its own window, which this one is not told about.
      client.fetchQuery({ queryFn: getAppConfig, queryKey: configQueryKey, staleTime: 0 }),
    ]);
    const plan = planQuickChat({
      appConfig,
      backgroundNames: backgrounds.map((background) => background.name),
      characterName,
      characters,
      defaultName: t("template.defaultName"),
      defaultScenario: t("template.defaultScenario"),
      dialogFormats,
      lastSession,
      mobileAccessEnabled,
      rememberedPlayer: previousPlayer(characters),
      templates,
    });
    const { session, template } = plan.complete(
      plan.generateInput ? await generateTemplate(plan.generateInput) : undefined,
    );
    const savedSession = await saveTemplateLaunch(session);
    const snapshot = await launchChat(
      {
        ...synchronizeChatLaunchPayloadWithSession(
          buildChatLaunchPayload({
            backgroundName: session.background,
            effectNames: session.effectNames,
            mediaSelectionMode: "indexed",
            mobileAccessEnabled: Boolean(session.enableMobileAccess),
            outputFormat: session.outputFormat,
            resetHistory: true,
            runtime: session,
            selectedCharacters: session.selectedCharacters,
            template,
            useCg: session.useCg,
          }),
          savedSession,
        ),
        conversationTitle: resolveConversationTitle(),
        editorSession: savedSession,
      },
      options,
    );
    // The setup page keeps its options and only learns which chat was the last one.
    client.setQueryData<TemplateLaunchSession | null>(
      sessionQueryKey,
      (current) => current && synchronizeTemplateLaunchSessionWithSnapshot(current, snapshot),
    );
    if (!lastSession) {
      void client.invalidateQueries({ queryKey: sessionQueryKey });
    }
    return snapshot;
  };

  /** Resolves to whether the sentence has left the box; a failed start keeps it there. */
  const start = async (characterName: string, sentence: string): Promise<boolean> => {
    if (initializationPending) {
      return false;
    }
    let snapshot: ChatSnapshot;
    try {
      snapshot = await runChatInitialization((options) => launch(characterName, options));
    } catch {
      // The start dialog stays open with the reason.
      void refreshRuntimeStatus();
      return false;
    }
    void client.invalidateQueries({ queryKey: conversationsQueryKey });
    await updateRuntimeStatusFromSnapshot(snapshot);
    if (await offerMissingDependency(snapshot)) {
      return false;
    }

    // The chat takes messages before its window exists, so the window opens with the sentence already in it.
    let delivered = true;
    if (sentence) {
      try {
        await sendChatCommand({ payload: sentence, type: "send-message" });
      } catch (error) {
        delivered = false;
        showToast({
          kind: "error",
          message: `${sentence} (${formatPlatformError(error, t)})`,
          title: t("quickChat.sendFailed"),
        });
      }
    }
    void client.invalidateQueries({ exact: true, queryKey: chatQueryKey });
    onStarted?.(snapshot);
    try {
      await openChat(snapshot);
    } catch (error) {
      showToast({ kind: "error", message: formatPlatformError(error, t), title: t("quickChat.openFailed") });
    }
    return delivered;
  };

  return { blocked: runtimeLaunchDisabled, pending: initializationPending, start };
}
