import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";

import { agentApi, agentQueryKey, listAgentSessions } from "../../entities/agent/repository";
import { isTerminal } from "../../entities/agent/events";
import { canResumeAgentQueue } from "../../entities/agent/useAgentRuntime";
import { MessageText } from "../../entities/agent/ui/MessageText";
import { TaskTurn } from "../../entities/agent/ui/TaskTurn";
import type { AgentArtifact, AgentSession } from "../../shared/platform/agentTypes";
import { useI18n } from "../../shared/i18n";
import type { MessageKey } from "../../shared/i18n";
import { Button, Dialog, QueryErrorState } from "../../shared/ui";
import { useAgentConversation } from "./useAgentConversation";
import { UserMessage } from "./UserMessage";
import { useAgentComposer } from "./AgentComposer";
import "../../entities/agent/ui/agent-ui.css";
import "./agent.css";

export function AgentPanel({ enabled = true, onNavigate }: { enabled?: boolean; onNavigate?: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [selectedId, setSelected] = useState("");
  const [artifact, setArtifact] = useState<{ title: string; text: string } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const runtime = useQuery({
    queryKey: [...agentQueryKey, "runtime"],
    queryFn: ({ signal }) => agentApi().runtime(signal),
    enabled,
    refetchInterval: enabled ? 1500 : false,
    retry: false,
  });
  const sessions = useQuery({
    queryKey: [...agentQueryKey, "sessions"],
    queryFn: ({ signal }) => listAgentSessions(signal),
    enabled,
    refetchInterval: enabled ? 3000 : false,
    retry: false,
  });
  const session = sessions.data?.find((item) => item.sessionId === selectedId) ?? sessions.data?.[0];
  const selected = session?.sessionId ?? "";
  const { tasks, transcript } = useAgentConversation(selected, enabled);
  const pending = tasks.data?.some((task) => !isTerminal(task.status)) ?? false;
  const refresh = () => queryClient.invalidateQueries({ queryKey: agentQueryKey });
  const { composer, form, sending, forget, thumbnails } = useAgentComposer(selected, async () => {
    stickToBottom.current = true;
    await refresh();
  });
  const create = useMutation({
    mutationFn: () => agentApi().createSession(),
    onSuccess: async (value) => {
      queryClient.setQueryData<AgentSession[]>([...agentQueryKey, "sessions"], (current) => [
        ...(current ?? []).filter((item) => item.sessionId !== value.sessionId),
        value,
      ]);
      setSelected(value.sessionId);
      await queryClient.invalidateQueries({ queryKey: [...agentQueryKey, "sessions"] });
      composer.current?.focus();
    },
  });
  const close = useMutation({
    mutationFn: (sessionId: string) => agentApi().closeSession(sessionId),
    onSuccess: async (_, sessionId) => {
      forget(sessionId);
      if (selected === sessionId) setSelected("");
      await queryClient.invalidateQueries({ queryKey: [...agentQueryKey, "sessions"] });
    },
  });
  const prepare = useMutation({ mutationFn: () => agentApi().start(), onSettled: refresh });
  const resume = useMutation({ mutationFn: () => agentApi().resumeQueue(), onSettled: refresh });
  const cancel = useMutation({ mutationFn: (taskId: string) => agentApi().cancelTask(taskId), onSettled: refresh });
  const readArtifact = useMutation({
    mutationFn: (value: AgentArtifact) => agentApi().readArtifact(value.artifactId, value.revision),
    onSuccess: (value) => setArtifact({ title: value.artifact.title, text: value.text ?? "" }),
  });
  useEffect(() => {
    if (sessions.data && selectedId !== selected) setSelected(selected);
  }, [selected, selectedId, sessions.data]);
  useEffect(() => {
    stickToBottom.current = true;
  }, [selected]);
  const scrollVersion = tasks.data
    ?.map((task) => `${task.taskId}:${transcript.data?.[task.taskId]?.nextSeq ?? 0}`)
    .join("|");
  useEffect(() => {
    if (stickToBottom.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [selected, scrollVersion]);
  const builtin = runtime.data?.executors?.find((entry) => entry.id === "builtin");
  const ready = runtime.data?.status === "ready" && !runtime.data.configurationChanged && !!runtime.data.modelRef;
  const canResume = canResumeAgentQueue(runtime.data);
  const compatible = !!session && session.modelRef === runtime.data?.modelRef;
  const error = create.error ?? close.error ?? prepare.error ?? resume.error ?? cancel.error ?? readArtifact.error;
  const phaseKey = `agent.phase.${runtime.data?.phase}` as MessageKey;
  return (
    <div className="agent-panel">
      <div className="agent-panel__toolbar">
        <p>{t("agent.subtitle")}</p>
        <div className="agent-actions">
          <Link onClick={onNavigate} to="/settings/api">
            {t("nav.api")}
          </Link>
          <Link onClick={onNavigate} to="/settings/tools">
            {t("nav.tools")}
          </Link>
          <Button
            disabled={!ready}
            icon={<Plus aria-hidden />}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            {t("agent.newSession")}
          </Button>
        </div>
      </div>
      {runtime.error ? (
        <QueryErrorState
          error={runtime.error}
          onRetry={() => void runtime.refetch()}
          retryLabel={t("common.retry")}
          title={t("agent.loadFailed")}
        />
      ) : null}
      {runtime.data?.preview ? <p className="agent-notice">{t("agent.preview")}</p> : null}
      {runtime.data && (runtime.data.status === "preparing" || builtin?.installation === "preparing") ? (
        <div className="agent-notice" role="status">
          <span>
            {["configure", "verify", "download", "extract"].includes(runtime.data.phase)
              ? t(phaseKey)
              : t("agent.preparing")}
          </span>
          <progress aria-label={t("agent.preparing")} max={1} value={runtime.data.progress} />
        </div>
      ) : null}
      {runtime.data?.status === "error" || runtime.data?.status === "idle" ? (
        <div className="agent-notice">
          <p>{runtime.data.error?.message ?? t("agent.notReady")}</p>
          <Button loading={prepare.isPending} onClick={() => prepare.mutate()}>
            {t("agent.retryPrepare")}
          </Button>
        </div>
      ) : null}
      {builtin?.configured === false && !runtime.data?.configurationChanged ? (
        <p className="agent-notice" role="status">
          {t("agent.builtinNeedsModel")}
        </p>
      ) : null}
      {runtime.data?.configurationChanged ? (
        <div className="agent-notice">
          <p>{t("agent.configurationChanged")}</p>
          <Button loading={prepare.isPending} onClick={() => prepare.mutate()}>
            {t("agent.applyConfiguration")}
          </Button>
        </div>
      ) : null}
      {runtime.data?.queuePaused ? (
        <div className="agent-notice">
          <p>{t("agent.queuePaused")}</p>
          <Button disabled={!canResume} loading={resume.isPending} onClick={() => resume.mutate()}>
            {t("agent.resumeQueue")}
          </Button>
        </div>
      ) : null}
      {sessions.error ? (
        <QueryErrorState
          error={sessions.error}
          onRetry={() => void sessions.refetch()}
          retryLabel={t("common.retry")}
          title={t("agent.loadFailed")}
        />
      ) : null}
      <div className="agent-tabs" role="tablist" aria-label={t("agent.sessions")}>
        {sessions.data?.map((item, index) => {
          const name = t("agent.session", { number: index + 1 });
          return (
            <div
              className={`agent-tab${selected === item.sessionId ? " agent-tab--selected" : ""}`}
              key={item.sessionId}
            >
              <button
                aria-controls="agent-conversation"
                aria-selected={selected === item.sessionId}
                id={`agent-tab-${item.sessionId}`}
                onClick={() => setSelected(item.sessionId)}
                onKeyDown={(event) => {
                  const items = sessions.data ?? [];
                  const next =
                    event.key === "ArrowRight"
                      ? (index + 1) % items.length
                      : event.key === "ArrowLeft"
                        ? (index - 1 + items.length) % items.length
                        : event.key === "Home"
                          ? 0
                          : event.key === "End"
                            ? items.length - 1
                            : -1;
                  if (next >= 0) {
                    event.preventDefault();
                    setSelected(items[next].sessionId);
                    document.getElementById(`agent-tab-${items[next].sessionId}`)?.focus();
                  }
                }}
                role="tab"
                tabIndex={selected === item.sessionId ? 0 : -1}
                type="button"
              >
                {name}
              </button>
              <button
                aria-label={t("agent.closeSession", { name })}
                disabled={close.isPending || sending === item.sessionId || (selected === item.sessionId && pending)}
                onClick={() => close.mutate(item.sessionId)}
                type="button"
              >
                <X aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <section
        aria-labelledby={selected ? `agent-tab-${selected}` : undefined}
        className="agent-conversation"
        id="agent-conversation"
        role="tabpanel"
      >
        <div
          className="agent-history"
          onScroll={() => {
            if (scroll.current)
              stickToBottom.current =
                scroll.current.scrollHeight - scroll.current.scrollTop - scroll.current.clientHeight < 100;
          }}
          ref={scroll}
        >
          {!selected || !tasks.data?.length ? (
            <div className="agent-empty">
              <Bot aria-hidden />
              <h3>{t("agent.welcome")}</h3>
              <p>{t(selected ? "agent.emptySession" : "agent.empty")}</p>
            </div>
          ) : null}
          {tasks.error || transcript.error ? (
            <QueryErrorState
              error={tasks.error ?? transcript.error}
              onRetry={() => void refresh()}
              retryLabel={t("common.retry")}
              title={t("agent.loadFailed")}
            />
          ) : null}
          <div aria-live="polite" role="log" aria-label={t("agent.history")}>
            {tasks.data?.map((task) => (
              <TaskTurn
                cancelling={cancel.isPending && cancel.variables === task.taskId}
                enabled={enabled}
                key={task.taskId}
                onAnswered={() => void refresh()}
                onArtifact={(value) => readArtifact.mutate(value)}
                onCancel={() => cancel.mutate(task.taskId)}
                task={task}
                transcript={transcript.data?.[task.taskId]}
                userContent={
                  <UserMessage text={task.input.text} thumbnail={thumbnails.get(task.taskId)} Text={MessageText} />
                }
              />
            ))}
          </div>
        </div>
        {session && ready && !compatible ? <p className="agent-notice">{t("agent.sessionMismatch")}</p> : null}
        {error ? (
          <p className="agent-error agent-action-error" role="alert">
            {error.message}
          </p>
        ) : null}
        {session ? form(ready && compatible && !runtime.data?.queuePaused && !pending) : null}
      </section>
      <Dialog
        closeLabel={t("common.close")}
        onClose={() => setArtifact(null)}
        open={!!artifact}
        title={artifact?.title ?? ""}
      >
        <MessageText text={artifact?.text ?? ""} />
      </Dialog>
    </div>
  );
}
