import { useQueryClient } from "@tanstack/react-query";

import { resolveConversationTitle } from "../../../entities/chat/conversationTitle";
import {
  chatQueryKey,
  conversationsQueryKey,
  getChatRuntimeStatus,
  getChatSnapshot,
  launchChat,
  prepareConversation,
} from "../../../entities/chat/repository";
import { prepareStoryLaunch, startStorySession, storyLibraryQueryKey } from "../../../entities/story/repository";
import { useI18n } from "../../../shared/i18n";
import { ChatInitializationDialog } from "../../chat-startup/ChatInitializationDialog";
import { useChatInitialization } from "../../chat-startup/useChatInitialization";
import { useChatLaunchGuard } from "../../chat-startup/useChatLaunchGuard";
import { useMobileAccessLaunch } from "../../mobile-access/useMobileAccessLaunch";
import { useMobileAccessPreference } from "../../mobile-access/useMobileAccessPreference";

const pendingAttachmentKey = "story.pending-attachment.v1";

function pendingAttachment() {
  try {
    return JSON.parse(localStorage.getItem(pendingAttachmentKey) || "null") as {
      storyPath: string;
      historyPath: string;
      sessionId: string;
    } | null;
  } catch {
    return null;
  }
}

export interface StoryLaunchRequest {
  conversationId?: string;
  conversationTitle?: string;
  historyPath?: string;
  storyPath: string;
}

/**
 * Starts a story chat and attaches the story to it.
 * Call it from a component that stays on screen until the launch has settled: the chat counts as running before the
 * story is attached, and the progress and QR dialogs live here. Render `dialogs` once; `launch` rejects on failure.
 */
export function useStoryLaunch() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [mobileAccessEnabled] = useMobileAccessPreference();
  const mobileAccess = useMobileAccessLaunch();
  const init = useChatInitialization();
  const { runtimeClosing, updateRuntimeStatusFromSnapshot } = useChatLaunchGuard();

  const launch = async ({ conversationId, conversationTitle, historyPath = "", storyPath }: StoryLaunchRequest) => {
    const snapshot = await init.runChatInitialization(async (options) => {
      const status = await getChatRuntimeStatus();
      let launched;
      if (status.state !== "idle") {
        const pending = pendingAttachment();
        if (!pending || pending.storyPath !== storyPath || pending.historyPath !== historyPath) {
          throw new Error(t("story.launch.busy"));
        }
        const current = await getChatSnapshot();
        if (status.state === "closing" || !pending.sessionId || current.sessionId !== pending.sessionId) {
          throw new Error(t("story.launch.changed"));
        }
        launched = current;
      } else {
        const payload = await prepareStoryLaunch(storyPath, historyPath);
        const launchPayload = conversationId
          ? { ...(await prepareConversation(conversationId)), scenario: payload.scenario, storyPath }
          : { ...payload, conversationTitle: historyPath ? undefined : resolveConversationTitle(conversationTitle) };
        launched = await launchChat({ ...launchPayload, enableMobileAccess: mobileAccessEnabled }, options);
        localStorage.setItem(
          pendingAttachmentKey,
          JSON.stringify({ storyPath, historyPath, sessionId: launched.sessionId }),
        );
        await updateRuntimeStatusFromSnapshot(launched);
      }
      const story = await startStorySession(storyPath);
      return { ...launched, ...story };
    });
    client.setQueryData(chatQueryKey, snapshot);
    void client.invalidateQueries({ queryKey: storyLibraryQueryKey });
    void client.invalidateQueries({ queryKey: conversationsQueryKey });
    await mobileAccess.openChat(snapshot);
    localStorage.removeItem(pendingAttachmentKey);
  };

  return {
    /** A launch cannot begin now: one is under way, or the last chat is still closing. */
    blocked: runtimeClosing || init.initializationPending,
    dialogs: (
      <>
        <ChatInitializationDialog
          error={init.initializationError}
          onClose={init.closeInitialization}
          open={init.initializationOpen}
          pending={init.initializationPending}
          task={init.initializationTask}
        />
        {mobileAccess.dialog}
      </>
    ),
    launch,
    pending: init.initializationPending,
  };
}
