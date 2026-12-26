import { useState } from "react";
import { Plus, X } from "lucide-react";

import { PermissionLevel } from "../../../entities/agent/ui/PermissionLevel";
import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import {
  Button,
  definePageSection,
  FilePicker,
  IconButton,
  PathDisplay,
  type PageSectionProps,
} from "../../../shared/ui";
import type { SystemSettingsPageContext } from "../systemSettingsContext";
import { AgentExecutorSettings } from "../AgentExecutorSettings";

/** Where the assistant may work, and how much it may do without asking. */
export function SystemAgentFoldersSection({ ctx, id }: PageSectionProps<SystemSettingsPageContext>) {
  const { t } = useI18n();
  const [pending, setPending] = useState("");
  const folders = ctx.draft.agent_authorized_dirs ?? [];
  const disabled = ctx.savePending;

  const setFolders = (next: string[]) =>
    ctx.setDraft((current) => (current ? { ...current, agent_authorized_dirs: next } : current));

  const addFolder = (raw: string) => {
    const path = raw.trim();
    if (path && !folders.includes(path)) {
      setFolders([...folders, path]);
    }
    setPending("");
  };

  return (
    <section className="section agent-folders-settings page-section-anchor" id={id}>
      <div className="section__header">
        <div>
          <h2 className="section__title">{t("agent.folders.title")}</h2>
          <p className="section__description">{t("agent.folders.description")}</p>
        </div>
      </div>
      {folders.length ? (
        <ul className="agent-folders-settings__list">
          {folders.map((folder) => (
            <li className="agent-folders-settings__item" key={folder}>
              <PathDisplay path={folder} />
              <IconButton
                disabled={disabled}
                label={t("agent.folders.remove", { path: folder })}
                onClick={() => setFolders(folders.filter((item) => item !== folder))}
              >
                <X aria-hidden className="icon-button__icon" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="agent-folders-settings__empty">{t("agent.folders.empty")}</p>
      )}
      <div className="agent-folders-settings__add">
        <FilePicker
          aria-label={t("agent.folders.placeholder")}
          disabled={disabled}
          onChange={(event) => setPending(event.target.value)}
          onPathChange={addFolder}
          pickLabel={t("agent.folders.pick")}
          pickerMode="directory"
          pickerTitle={t("agent.folders.title")}
          placeholder={t("agent.folders.placeholder")}
          value={pending}
        />
        <Button
          disabled={disabled || !pending.trim()}
          icon={<Plus aria-hidden className="button__icon" />}
          onClick={() => addFolder(pending)}
        >
          {t("agent.folders.add")}
        </Button>
      </div>
      <h3 className="section__title agent-folders-settings__level">{t("agent.level.title")}</h3>
      <PermissionLevel />
      <AgentExecutorSettings />
    </section>
  );
}

export const pageSection = definePageSection<SystemSettingsPageContext>({
  Component: SystemAgentFoldersSection,
  id: "system-agent-folders",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "agent.folders.title",
  order: 65,
});
