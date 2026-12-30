import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";

import {
  chatQueryKey,
  chatObserverQueryKey,
  conversationsQueryKey,
  getChatObserverSnapshot,
  getCurrentConversation,
} from "../../entities/chat/repository";
import { showChatSurface } from "../../shared/desktop/chatWindow";
import { useI18n } from "../../shared/i18n";
import { platformErrorCode } from "../../shared/platform/errors";
import type { ConversationSummary } from "../../shared/platform/types";
import { Button, Dialog } from "../../shared/ui";
import { closeChatRuntime } from "../chat-startup/runtimeState";
import type { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { MobileAccessDialog } from "../mobile-access/MobileAccessDialog";

const POLL_INTERVAL_MS = 1200;

export type ActiveConversationGuard = Pick<
  ReturnType<typeof useChatLaunchGuard>,
  "runtimeState" | "runtimeClosing" | "updateRuntimeStatusFromSnapshot"
>;

/** The chat that is running now, and what can be done with it from the list of chats. */
export interface ActiveConversation {
  /** A chat is running or being closed. */
  active: boolean;
  /** The chat is ending; its actions wait. */
  busy: boolean;
  conversation: ConversationSummary | null;
  /** The QR and end-chat dialogs; render them once next to whatever shows the actions. */
  dialogs: ReactNode;
  /** A failure of this chat's own status or of opening it. */
  errorMessage: string;
  mobileAccessEnabled: boolean;
  openChat: () => Promise<void>;
  /** The running chat's state is known, so it can be opened or ended. */
  ready: boolean;
  /** Set when the running chat's state could not be read. */
  refresh: (() => void) | null;
  requestEnd: () => void;
  showQr: () => void;
}

export function useActiveConversation(guard: ActiveConversationGuard): ActiveConversation {
  const { t } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { runtimeState, runtimeClosing, updateRuntimeStatusFromSnapshot } = guard;
  const active = runtimeState === "running" || runtimeClosing;
  const snapshot = useQuery({
    queryKey: chatObserverQueryKey,
    queryFn: getChatObserverSnapshot,
    enabled: active,
    refetchInterval: active ? POLL_INTERVAL_MS : false,
    staleTime: 0,
  });
  const current = useQuery({
    queryKey: [...chatQueryKey, "current-conversation", snapshot.data?.sessionId],
    queryFn: getCurrentConversation,
    enabled: active && snapshot.isSuccess,
    refetchInterval: active ? POLL_INTERVAL_MS : false,
    staleTime: 0,
  });
  const [qrOpen, setQrOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{ sessionId?: string } | null>(null);
  const [ending, setEnding] = useState(false);
  const endingRef = useRef(false);
  const [error, setError] = useState("");
  const [endError, setEndError] = useState("");
  const busy = ending || runtimeClosing;

  useEffect(() => {
    setQrOpen(false);
    setConfirmation(null);
    setError("");
    setEndError("");
  }, [active, snapshot.data?.sessionId]);

  const openChat = async () => {
    setError("");
    try {
      const fresh = await getChatObserverSnapshot();
      await updateRuntimeStatusFromSnapshot(fresh);
      if (fresh.chatProcessRunning && !fresh.chatRuntimeClosing) {
        setQrOpen(false);
        await showChatSurface({ navigate, snapshot: fresh });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const endChat = async () => {
    if (!confirmation || endingRef.current || runtimeClosing) return;
    endingRef.current = true;
    setEnding(true);
    setEndError("");
    try {
      const fresh = await getChatObserverSnapshot();
      if (fresh.sessionId !== confirmation.sessionId) {
        throw new Error(t("conversation.activeChanged"));
      }
      const closed = await closeChatRuntime({ expectedSessionId: confirmation.sessionId ?? "" });
      await client.cancelQueries({ queryKey: chatObserverQueryKey, exact: true });
      client.setQueryData(chatObserverQueryKey, closed);
      await client.cancelQueries({ queryKey: chatQueryKey, exact: true });
      client.setQueryData(chatQueryKey, closed);
      await updateRuntimeStatusFromSnapshot(closed);
      setQrOpen(false);
      setConfirmation(null);
      await client.invalidateQueries({ queryKey: conversationsQueryKey });
    } catch (reason) {
      setEndError(
        platformErrorCode(reason) === "chat_session_changed"
          ? t("conversation.activeChanged")
          : reason instanceof Error
            ? reason.message
            : String(reason),
      );
    } finally {
      endingRef.current = false;
      setEnding(false);
    }
  };

  const mobileAccessEnabled = Boolean(snapshot.data?.mobileAccess?.enabled);
  const dialogs = active ? (
    <>
      <MobileAccessDialog
        info={qrOpen && !busy ? (snapshot.data?.mobileAccess ?? null) : null}
        onClose={() => setQrOpen(false)}
        onOpenLocalChat={openChat}
      />
      <Dialog
        open={Boolean(confirmation)}
        title={t("conversation.endChat")}
        closeLabel={t("common.close")}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setConfirmation(null);
        }}
        footer={
          <>
            <Button disabled={busy} onClick={() => setConfirmation(null)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy} loading={ending} variant="danger" onClick={() => void endChat()}>
              {t(busy ? "conversation.ending" : endError ? "conversation.retryEnd" : "conversation.endChat")}
            </Button>
          </>
        }
      >
        <p>{t(mobileAccessEnabled ? "conversation.endMobileConfirm" : "conversation.endConfirm")}</p>
        {endError && <p role="alert">{endError}</p>}
      </Dialog>
    </>
  ) : null;

  return {
    active,
    busy,
    conversation: current.data ?? null,
    dialogs,
    errorMessage:
      snapshot.isError || current.isError || error
        ? error || snapshot.error?.message || current.error?.message || ""
        : "",
    mobileAccessEnabled,
    openChat,
    ready: snapshot.isSuccess,
    refresh: snapshot.isError ? () => void snapshot.refetch() : null,
    requestEnd: () => {
      setEndError("");
      setConfirmation({ sessionId: snapshot.data?.sessionId });
    },
    showQr: () => setQrOpen(true),
  };
}
