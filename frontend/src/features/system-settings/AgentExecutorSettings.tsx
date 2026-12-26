import { useEffect, useId, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Sparkles } from "lucide-react";

import { agentApi, agentQueryKey } from "../../entities/agent/repository";
import { useAgentRuntime } from "../../entities/agent/useAgentRuntime";
import type { ExecutorPreferences, ExecutorSettings } from "../../shared/platform/agentTypes";
import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import { AgentExecutorCard, executorProblem, ExecutorMark, isAbsent, isSignedOut } from "./AgentExecutorCard";
import "./AgentExecutorSettings.css";

const key = [...agentQueryKey, "executor-settings"];
type Change = { refresh: true } | { settings: ExecutorPreferences; revision: string };

export function AgentExecutorSettings() {
  const { t } = useI18n();
  const group = useId();
  const cache = useQueryClient();
  const api = agentApi().executorSettings;
  const runtime = useAgentRuntime({ enabled: !!api, interval: 5000 });
  const executors = runtime.snapshot?.executors;
  const [draft, setDraft] = useState<Extract<Change, { revision: string }> | null>(null);
  const [notice, setNotice] = useState<"conflict" | "failure" | "saved" | "">("");
  const query = useQuery({
    queryKey: key,
    enabled: !!api && !!executors?.length,
    queryFn: async () => {
      const data = await api!();
      if ("error" in data) throw new Error(data.error);
      return data;
    },
    refetchInterval: ({ state }) => (state.data?.busy.length ? 1000 : false),
    retry: false,
  });
  const mutate = useMutation({
    mutationFn: (change: Change) => api!(change),
    onSuccess: (result, change) => {
      if ("error" in result) {
        setNotice(result.error === "conflict" ? "conflict" : "failure");
        if (result.error === "conflict") {
          setDraft(null);
          void query.refetch();
        }
        return;
      }
      cache.setQueryData<ExecutorSettings>(key, result);
      if ("settings" in change) {
        setDraft(null);
        setNotice("saved");
      } else setNotice("");
    },
    onError: () => setNotice("failure"),
  });
  const data = query.data;
  const settings = draft?.settings ?? data?.settings;
  const busy = mutate.isPending || !!data?.busy.length;
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!requested && data && !busy && Object.values(data.catalogs).some((c) => Date.now() / 1000 - c.checked >= 900)) {
      setRequested(true);
      mutate.mutate({ refresh: true });
    }
  }, [data, busy, requested, mutate.mutate]);
  if (!api || !executors?.length) return null;
  if (!data || !settings)
    return (
      <div className="agent-permission-level agent-routing">
        <h3 className="section__title">{t("agent.routing.title")}</h3>
        <p role="status">{t(query.isError ? "agent.routing.failure" : "agent.routing.loading")}</p>
        {query.isError ? (
          <Button className="agent-routing__retry" loading={query.isFetching} onClick={() => void query.refetch()}>
            {t("agent.routing.refresh")}
          </Button>
        ) : null}
      </div>
    );
  const update = (next: ExecutorPreferences) => {
    setDraft({ settings: next, revision: draft?.revision ?? data.revision });
    setNotice("");
  };
  const invalid = executors.some(
    ({ id }) => settings.defaults[id] && executorProblem(data.catalogs[id], settings.defaults[id]),
  );
  const saving = mutate.isPending && !!mutate.variables && "settings" in mutate.variables;
  const status = saving
    ? ""
    : busy
      ? t("agent.routing.loading")
      : notice
        ? t(`agent.routing.${notice}`)
        : draft
          ? t("agent.routing.unsaved")
          : "";
  const choice = (id: string, mark: ReactNode, name: string, reason = "", blocked = false) => (
    <label className="agent-routing__choice" key={id}>
      <input
        checked={settings.primary === id}
        disabled={busy || blocked}
        name={group}
        onChange={() => update({ ...settings, primary: id })}
        type="radio"
        value={id}
      />
      <span>
        {mark}
        <b>
          {name}
          {reason ? <small> {reason}</small> : null}
        </b>
      </span>
    </label>
  );
  return (
    <div className="agent-permission-level agent-routing">
      <div className="agent-routing__head">
        <h3 className="section__title">{t("agent.routing.title")}</h3>
        <Button
          disabled={busy}
          icon={<RefreshCw aria-hidden className="button__icon" />}
          loading={busy && !saving}
          onClick={() => mutate.mutate({ refresh: true })}
        >
          {t("agent.routing.refresh")}
        </Button>
      </div>
      <fieldset className="agent-routing__primary">
        <legend>{t("agent.routing.primary")}</legend>
        <div>
          {choice(
            "auto",
            <span aria-hidden className="agent-routing__mark">
              <Sparkles />
            </span>,
            t("agent.routing.auto"),
          )}
          {executors.map((executor) => {
            const signedOut = isSignedOut(executor, data.catalogs[executor.id]);
            return choice(
              executor.id,
              <ExecutorMark id={executor.id} />,
              executor.name,
              isAbsent(executor) ? t("agent.routing.absent") : signedOut ? t("agent.routing.signedOut") : "",
              !executor.adapter || !executor.enabled || isAbsent(executor) || signedOut,
            );
          })}
        </div>
      </fieldset>
      <div aria-hidden className="agent-routing__caps">
        <span>{t("agent.routing.defaults")}</span>
        <span>{t("agent.routing.model")}</span>
        <span>{t("agent.routing.effort")}</span>
      </div>
      {executors.map((executor) => (
        <AgentExecutorCard
          busy={busy}
          catalog={data.catalogs[executor.id]}
          executor={executor}
          key={executor.id}
          onChange={(profile) => update({ ...settings, defaults: { ...settings.defaults, [executor.id]: profile } })}
          profile={settings.defaults[executor.id] ?? { model: "", effort: "" }}
        />
      ))}
      <div className="agent-routing__actions">
        <span data-problem={notice === "conflict" || notice === "failure" || undefined} role="status">
          {status}
        </span>
        <Button
          disabled={busy || !draft || invalid}
          loading={saving}
          onClick={() => draft && mutate.mutate(draft)}
          variant="primary"
        >
          {t("agent.routing.save")}
        </Button>
      </div>
    </div>
  );
}
