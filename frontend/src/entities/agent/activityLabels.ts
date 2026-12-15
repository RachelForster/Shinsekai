import type { MessageKey, TranslateFn } from "../../shared/i18n";
import type { AgentActivityEntry } from "./events";

/** Readable names for the tools and phases an agent reports while it works. */
const labels: Record<string, MessageKey> = {
  starting: "agent.activity.starting",
  thinking: "agent.thinking",
  responding: "agent.activity.responding",
  retrying: "agent.activity.retrying",
  compacting: "agent.activity.compacting",
  read: "agent.activity.read",
  write: "agent.activity.write",
  edit: "agent.activity.edit",
  bash: "agent.activity.command",
  powershell: "agent.activity.command",
  grep: "agent.activity.search",
  find: "agent.activity.find",
  ls: "agent.activity.listFiles",
  "characters.list": "agent.activity.characterNames",
  "characters.get": "agent.activity.character",
  "characters.save": "agent.activity.saveCharacter",
  "plugins.list": "agent.activity.plugins",
  "plugins.registry": "agent.activity.registry",
  "plugins.inspect": "agent.activity.plugin",
  "plugins.install": "agent.activity.installPlugin",
  "plugins.tools": "agent.activity.pluginTools",
  playwright_search_web: "agent.activity.webSearch",
  playwright_navigate: "agent.activity.webNavigate",
  playwright_get_text: "agent.activity.webRead",
  "app.config": "agent.activity.config",
  "logs.read": "agent.activity.logs",
};

export interface ActivityDescription {
  label: string;
  target: string;
}

/** A label for what the activity does and the object it works on (a reading skill shows its name). */
export function describeActivity(activity: AgentActivityEntry, t: TranslateFn): ActivityDescription {
  const path = activity.target.replace(/\\/g, "/");
  const skill = activity.name === "read" ? /\/skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1] : null;
  const known = labels[activity.name];
  return {
    label: t(skill ? "agent.activity.skill" : (known ?? "agent.activity.tool")),
    target: skill ?? (known ? activity.target : `${activity.name}${activity.target ? ` · ${activity.target}` : ""}`),
  };
}

/** The most recently started activity that is still running, if any. */
export function currentActivity(activities: readonly AgentActivityEntry[]): AgentActivityEntry | undefined {
  let latest: AgentActivityEntry | undefined;
  for (const activity of activities) {
    if (activity.status === "running" && (!latest || activity.eventSeq > latest.eventSeq)) latest = activity;
  }
  return latest;
}
