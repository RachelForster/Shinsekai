import { useEffect, useState } from "react";
import { Brain, Check, CircleAlert, LoaderCircle } from "lucide-react";

import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentTaskStatus } from "../../../shared/platform/agentTypes";
import { currentActivity, describeActivity } from "../activityLabels";
import { isTerminal, type AgentActivityEntry, type AgentTranscript } from "../events";
import { MessageText } from "./MessageText";
import "./WorkLog.css";

/** The model's own phases only fill the live line at the end; a finished one says nothing. */
const isStep = (activity: AgentActivityEntry) => activity.kind !== "model" && activity.name !== "starting";

function secondsSince(activity: AgentActivityEntry, now: number) {
  const seconds = Math.floor((now - Date.parse(activity.startedAt)) / 1000);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
}

/** Thinking, actions and answers of one task in the order they happened. */
export function WorkLog({ transcript, status }: { transcript: AgentTranscript; status: AgentTaskStatus }) {
  const { t } = useI18n();
  const running = status === "running";
  const terminal = isTerminal(status);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const current = running ? currentActivity(transcript.activities) : undefined;
  return (
    <ol aria-label={t("agent.work.log")} className="agent-work-log">
      {transcript.timeline.map(({ kind, id }) => {
        if (kind === "thinking") {
          const text = transcript.thinking.find((item) => item.id === id)?.text.trim();
          return text ? (
            <li className="agent-work-log__thinking" key={`thinking:${id}`}>
              <small>
                <Brain aria-hidden />
                {t("agent.work.thought")}
              </small>
              <MessageText markdown text={text} />
            </li>
          ) : null;
        }
        if (kind === "message") {
          const text = transcript.messages.find((item) => item.id === id)?.text.trim();
          return text ? (
            <li className="agent-work-log__message" key={`message:${id}`}>
              <MessageText markdown text={text} />
            </li>
          ) : null;
        }
        const activity = transcript.activities.find((item) => item.activityId === id);
        if (!activity || !isStep(activity)) return null;
        const state = activity.status === "running" && terminal ? "interrupted" : activity.status;
        const Icon = state === "running" ? LoaderCircle : state === "succeeded" ? Check : CircleAlert;
        const { label, target } = describeActivity(activity, t);
        return (
          <li className="agent-work-log__step" data-state={state} key={`activity:${id}`}>
            <Icon aria-label={t(`agent.status.${state}` as MessageKey)} role="img" />
            <div>
              <strong>{label}</strong>
              {target ? <span>{target}</span> : null}
            </div>
          </li>
        );
      })}
      {current && !isStep(current) ? (
        <li className="agent-work-log__live">
          <LoaderCircle aria-hidden />
          <span>{describeActivity(current, t).label}</span>
          <small>{t("agent.activity.seconds", { count: secondsSince(current, now) })}</small>
        </li>
      ) : null}
    </ol>
  );
}
