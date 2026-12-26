import { useCallback, useState, type RefObject } from "react";
import { LogOut } from "lucide-react";
import { useInRouterContext, useNavigate, type NavigateFunction } from "react-router-dom";

import { useI18n } from "../../../shared/i18n";
import type { PluginActionRunContext, PluginSlotContribution } from "../../../shared/platform/types";
import { hasUseQueryExport, useOptionalQueryClient } from "../../../shared/plugin/optionalQueryClient";
import { renderPluginIcon } from "../../../shared/plugin/pluginIcons";
import {
  usePluginContributionRunner,
  usePluginSlotItems,
  type PluginPageTarget,
} from "../../../shared/plugin/usePluginSlotContributions";
import type { PhoneBarItem } from "./DialogStagePhoneBar";
import { PhoneStageDrawer, PhoneStageDrawerTile } from "./PhoneStageDrawer";

const contributionKey = ({ id, pluginId }: PluginSlotContribution) => `${pluginId}:${id}`;

interface PluginTileProps {
  /** The action was started and has not ended, maybe from a drawer that has closed since. */
  busy: boolean;
  context: PluginActionRunContext;
  contribution: PluginSlotContribution;
  navigate?: NavigateFunction;
  onClose: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  onRun: (key: string, action: Promise<void>) => void;
}

function PluginTileInner({ busy, context, contribution, navigate, onClose, onOpenPluginPage, onRun }: PluginTileProps) {
  const { canRun, run } = usePluginContributionRunner({ context, contribution, navigate, onOpenPluginPage });
  return (
    <PhoneStageDrawerTile
      disabled={!canRun || busy}
      icon={renderPluginIcon(contribution.icon)}
      id={contributionKey(contribution)}
      label={contribution.actionLabel || contribution.title}
      onClick={() => {
        onClose();
        onRun(contributionKey(contribution), run());
      }}
    />
  );
}

function RouterPluginTile(props: Omit<PluginTileProps, "navigate">) {
  const navigate = useNavigate();
  return <PluginTileInner {...props} navigate={navigate} />;
}

function PluginTile(props: Omit<PluginTileProps, "navigate">) {
  return useInRouterContext() ? <RouterPluginTile {...props} /> : <PluginTileInner {...props} />;
}

interface MoreDrawerProps {
  items: readonly PhoneBarItem[];
  onClose: () => void;
  onEndChat?: () => void;
  onOpenPluginPage: (target: PluginPageTarget) => void;
  open: boolean;
  pluginContext: PluginActionRunContext;
  triggerRef: RefObject<HTMLElement | null>;
}

function MoreDrawer({
  contributions,
  items,
  onClose,
  onEndChat,
  onOpenPluginPage,
  open,
  pluginContext,
  triggerRef,
}: MoreDrawerProps & { contributions: readonly PluginSlotContribution[] }) {
  const { t } = useI18n();
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const trackRun = useCallback((key: string, action: Promise<void>) => {
    setBusyKeys((keys) => new Set(keys).add(key));
    void action.finally(() => setBusyKeys((keys) => new Set([...keys].filter((other) => other !== key))));
  }, []);
  const choose = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <PhoneStageDrawer label={t("chat.toolbar.moreControls")} onClose={onClose} open={open} triggerRef={triggerRef}>
      {items.map((item) => (
        <PhoneStageDrawerTile
          active={item.active}
          disabled={item.disabled}
          icon={item.icon}
          id={item.id}
          key={item.id}
          label={item.label}
          onClick={choose(item.onClick)}
        />
      ))}
      {contributions.map((contribution) => (
        <PluginTile
          busy={busyKeys.has(contributionKey(contribution))}
          context={pluginContext}
          contribution={contribution}
          key={contributionKey(contribution)}
          onClose={onClose}
          onOpenPluginPage={onOpenPluginPage}
          onRun={trackRun}
        />
      ))}
      {onEndChat ? (
        <PhoneStageDrawerTile
          danger
          icon={<LogOut />}
          id="end-chat"
          label={t("chat.mobile.endChat")}
          onClick={choose(onEndChat)}
        />
      ) : null}
    </PhoneStageDrawer>
  );
}

function MoreDrawerWithPlugins(props: MoreDrawerProps) {
  const dialogActions = usePluginSlotItems("chat-dialog-actions");
  const topToolbar = usePluginSlotItems("chat-top-toolbar");
  return <MoreDrawer {...props} contributions={[...dialogActions, ...topToolbar]} />;
}

/**
 * The phone's one menu: every stage action as a labelled button, then what plugins add to the stage's
 * toolbars (nothing where plugins cannot be queried), and ending the chat last.
 */
export function PhoneStageMoreDrawer(props: MoreDrawerProps) {
  const queryClient = useOptionalQueryClient();
  return queryClient && hasUseQueryExport() ? (
    <MoreDrawerWithPlugins {...props} />
  ) : (
    <MoreDrawer {...props} contributions={[]} />
  );
}
