import { useId } from "react";
import { Bot } from "lucide-react";

import { BRAND_MARKS } from "../../modules/subscription-usage/brandMarks";
import { PLAN_EMBLEMS } from "../../modules/subscription-usage/planEmblems";
import { planLook, type PlanEmblemName } from "../../modules/subscription-usage/planTiers";
import { useI18n } from "../../shared/i18n";
import type { AgentExecutorState, ExecutorProfile, ExecutorSettings } from "../../shared/platform/agentTypes";
import { Select } from "../../shared/ui";
import { AgentEffortSlider } from "./AgentEffortSlider";
import { effortLevels, needsEffort, startingEffort } from "./agentEffortLevels";

type Catalog = ExecutorSettings["catalogs"][string] | undefined;

export const isAbsent = (executor: AgentExecutorState) => executor.installation === "missing";
/** DeepSeek Harness is never held back for its sign-in state. */
export const isSignedOut = (executor: AgentExecutorState, catalog: Catalog) =>
  executor.id !== "dsh" && catalog?.login === "no";

export function executorProblem(catalog: Catalog, { effort, model: id }: ExecutorProfile) {
  if (!id) return null;
  const model = catalog?.models.find((item) => item.id === id);
  if (!model) return "agent.routing.staleModel" as const;
  if (!effort) return needsEffort(model) ? ("agent.routing.pickEffort" as const) : null;
  return Object.hasOwn(model.efforts, effort) ? null : ("agent.routing.staleEffort" as const);
}

export function ExecutorMark({ id }: { id: string }) {
  const unique = useId().replace(/[^\w-]/g, "");
  const mark = BRAND_MARKS[id];
  return mark ? (
    <span
      aria-hidden
      className="agent-routing__mark"
      dangerouslySetInnerHTML={{ __html: mark.replaceAll("__ID__", unique) }}
    />
  ) : (
    <span aria-hidden className="agent-routing__mark">
      <Bot />
    </span>
  );
}

function ExecutorPlate({ catalog, executor }: { catalog: Catalog; executor: AgentExecutorState }) {
  const { t } = useI18n();
  const plate = (text: string, look = "free", emblem?: PlanEmblemName) => (
    <span className="agent-routing__plate" data-look={look} title={text}>
      {emblem ? (
        <svg
          aria-hidden
          dangerouslySetInnerHTML={{ __html: PLAN_EMBLEMS[emblem] }}
          fill="currentColor"
          viewBox="0 0 24 24"
        />
      ) : null}
      <span>{text}</span>
    </span>
  );
  if (isAbsent(executor)) return plate(t("agent.routing.absent"));
  if (executor.id === "builtin") return catalog?.version ? plate(`v${catalog.version}`) : null;
  if (executor.id === "dsh") return null;
  if (catalog?.login === "no") return plate(t("agent.routing.signedOut"), "signed-out", "lock");
  if (catalog?.login === "api") return plate(t("agent.routing.apiKey"), "free", "key");
  if (catalog?.plan) {
    const { emblem, tier } = planLook(executor.id, catalog.plan);
    return plate(catalog.plan, tier, emblem);
  }
  if (executor.id === "antigravity" && catalog?.login === "yes") return plate(t("agent.routing.planUnknown"));
  return catalog?.models.length && catalog.login !== "yes" ? plate(t("agent.routing.unverified")) : null;
}

interface AgentExecutorCardProps {
  busy: boolean;
  catalog: Catalog;
  executor: AgentExecutorState;
  onChange: (profile: ExecutorProfile) => void;
  profile: ExecutorProfile;
}

export function AgentExecutorCard({ busy, catalog, executor, onChange, profile }: AgentExecutorCardProps) {
  const { t } = useI18n();
  const models = catalog?.models ?? [];
  const model = models.find((item) => item.id === profile.model);
  const problem = busy ? null : executorProblem(catalog, profile);
  const absent = isAbsent(executor);

  const stops = model ? effortLevels(model) : [];
  if (model && !needsEffort(model)) stops.unshift({ id: "", name: t("agent.routing.modelDefault") });
  // Keep a saved value that is gone as a stop of its own, so the slider shows it until another one is chosen.
  if (model && !stops.some(({ id }) => id === profile.effort))
    stops.unshift({ id: profile.effort, name: t(profile.effort ? "agent.routing.missing" : "agent.routing.pick") });

  return (
    <div className="agent-routing__card" data-absent={absent || undefined} data-problem={problem ? true : undefined}>
      <div className="agent-routing__who" title={catalog?.version ? `v${catalog.version}` : undefined}>
        <ExecutorMark id={executor.id} />
        <div>
          <div className="agent-routing__name">
            <strong>{executor.name}</strong>
            <ExecutorPlate catalog={catalog} executor={executor} />
          </div>
          {problem ? <p className="agent-routing__problem">{t(problem)}</p> : null}
        </div>
      </div>
      <div className="agent-routing__field">
        <span aria-hidden className="agent-routing__label">
          {t("agent.routing.model")}
        </span>
        {models.length || profile.model ? (
          <Select
            aria-label={`${executor.name} ${t("agent.routing.model")}`}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value;
              onChange({ model: next, effort: startingEffort(models.find((item) => item.id === next)) });
            }}
            value={profile.model}
          >
            <option value="">{t("agent.routing.default")}</option>
            {profile.model && !model ? (
              <option disabled value={profile.model}>
                {t("agent.routing.missing")}
              </option>
            ) : null}
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        ) : (
          <p className="agent-routing__none">
            {t(
              absent
                ? "agent.routing.afterInstall"
                : isSignedOut(executor, catalog)
                  ? "agent.routing.afterSignIn"
                  : "agent.routing.empty",
            )}
          </p>
        )}
      </div>
      <div className="agent-routing__field" data-optional={models.length ? undefined : true}>
        <span aria-hidden className="agent-routing__label">
          {t("agent.routing.effort")}
        </span>
        {stops.length > 1 ? (
          <AgentEffortSlider
            disabled={busy}
            label={`${executor.name} ${t("agent.routing.effort")}`}
            onChange={(effort) => onChange({ model: profile.model, effort })}
            stops={stops}
            value={profile.effort}
          />
        ) : (
          <p className="agent-routing__none">
            {model
              ? stops[0]?.id
                ? stops[0].name
                : t("agent.routing.fixedEffort")
              : profile.model || !models.length
                ? "—"
                : t("agent.routing.default")}
          </p>
        )}
      </div>
    </div>
  );
}
