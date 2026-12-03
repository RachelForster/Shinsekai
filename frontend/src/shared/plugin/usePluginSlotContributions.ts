import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import type { NavigateFunction } from "react-router-dom";

import {
  listPluginSlotContributions,
  pluginSlotContributionsQueryKey,
  runPluginSlotContribution,
} from "../../entities/plugin/repository";
import { useOptionalI18n } from "../i18n";
import { formatPlatformError } from "../platform/errors";
import type {
  PluginActionRunContext,
  PluginConfigGroupSchema,
  PluginSlotContribution,
  PluginSlotContributionPageMode,
  PluginSlotId,
  PluginStageLayerOptions,
} from "../platform/types";
import { useOptionalToast } from "../ui";
import { useOptionalQueryClient } from "./optionalQueryClient";
import { localizePluginSlotContribution, resolveLocalizedText } from "./pluginI18n";
import { invalidatePluginRefreshTargets } from "./pluginRefresh";
import { isPluginSlotId } from "./slotIds";

export type PluginInsertMode = "append" | "prepend" | "replace";

export interface PluginRenderContext {
  contributionId: string;
  slot: PluginSlotId;
  title: string;
}

export interface PluginPageTarget {
  mode?: PluginSlotContributionPageMode;
  pageId: string;
  payload?: Record<string, unknown>;
  pluginId: string;
  presentationId?: string;
  stageLayer?: PluginStageLayerOptions;
}

/** Trusted in-process contribution kept for host-owned extensions and compatibility. */
export interface PluginUIContribution {
  configSchema?: PluginConfigGroupSchema[];
  icon?: ReactNode;
  id: string;
  permissions: string[];
  render: (context: PluginRenderContext) => ReactNode;
  slot: PluginSlotId;
  title: string;
}

export function normalizePluginContributions(contributions: PluginUIContribution[]): PluginUIContribution[] {
  const seen = new Set<string>();
  const normalized: PluginUIContribution[] = [];

  for (const contribution of contributions) {
    const id = contribution.id.trim();
    const title = contribution.title.trim();
    if (!id || !title || !isPluginSlotId(contribution.slot) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    normalized.push({
      ...contribution,
      id,
      permissions: [...contribution.permissions],
      title,
    });
  }

  return normalized;
}

export function normalizeSerializablePluginContributions(
  contributions: PluginSlotContribution[],
): PluginSlotContribution[] {
  const seen = new Set<string>();
  return contributions
    .map(
      (item): PluginSlotContribution => ({
        ...item,
        actionLabel: item.actionLabel.trim() || item.title.trim(),
        actionType:
          item.actionType === "open-plugin-page" || item.actionType === "callback"
            ? item.actionType
            : item.actionable
              ? "callback"
              : "none",
        description: item.description.trim(),
        id: item.id.trim(),
        pageId: item.pageId?.trim() ?? "",
        pageMode: item.pageMode === "overlay" || item.pageMode === "layer" ? item.pageMode : "navigate",
        pluginId: item.pluginId.trim(),
        presentation: item.presentation === "icon-only" ? "icon-only" : "button",
        title: item.title.trim(),
      }),
    )
    .filter((item) => {
      const key = `${item.pluginId}:${item.id}`;
      if (!item.id || !item.pluginId || !item.title || !isPluginSlotId(item.slot) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .sort((left, right) => left.order - right.order || left.title.localeCompare(right.title));
}

export function usePluginSlotItems(slot: PluginSlotId): PluginSlotContribution[] {
  const { language } = useOptionalI18n();
  const hasContributionApi = typeof listPluginSlotContributions === "function";

  const query = useQuery({
    enabled: hasContributionApi,
    queryFn: () => listPluginSlotContributions(),
    queryKey: pluginSlotContributionsQueryKey,
    retry: false,
    staleTime: 30_000,
  });

  return useMemo(
    () =>
      normalizeSerializablePluginContributions(query.data ?? [])
        .filter((item) => item.slot === slot)
        .map((item) => localizePluginSlotContribution(item, language)),
    [language, query.data, slot],
  );
}

export function usePluginContributionRunner({
  context,
  contribution,
  navigate,
  onInsertText,
  onLaunchConversation,
  onOpenPluginPage,
}: {
  context?: PluginActionRunContext;
  contribution: PluginSlotContribution;
  navigate?: NavigateFunction;
  onInsertText?: (text: string, mode: PluginInsertMode) => void;
  onLaunchConversation?: (id: string) => Promise<void>;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
}) {
  const [running, setRunning] = useState(false);
  const queryClient = useOptionalQueryClient();
  const { language, t } = useOptionalI18n();
  const { showToast } = useOptionalToast();

  const canRun =
    contribution.actionable &&
    (contribution.actionType === "callback" ||
      (contribution.actionType === "open-plugin-page" &&
        Boolean(contribution.pageId) &&
        Boolean(onOpenPluginPage || navigate)));

  const run = async () => {
    if (!contribution.actionable || running) {
      return;
    }
    if (contribution.actionType === "open-plugin-page") {
      if (!contribution.pageId) {
        return;
      }
      if (onOpenPluginPage) {
        onOpenPluginPage({
          mode: contribution.pageMode,
          pageId: contribution.pageId,
          pluginId: contribution.pluginId,
          ...(contribution.stageLayer ? { stageLayer: contribution.stageLayer } : {}),
        });
      } else if (navigate) {
        navigate(
          `/settings/plugins/${encodeURIComponent(contribution.pluginId)}/${encodeURIComponent(contribution.pageId)}`,
        );
      }
      return;
    }
    if (contribution.actionType !== "callback") {
      return;
    }
    setRunning(true);
    try {
      const runContext = context ? { ...context, locale: context.locale ?? language } : undefined;
      const result = runContext
        ? await runPluginSlotContribution(contribution.pluginId, contribution.id, runContext)
        : await runPluginSlotContribution(contribution.pluginId, contribution.id);
      if (queryClient) {
        invalidatePluginRefreshTargets(queryClient, result.refresh);
      }
      if (result.conversationId && onLaunchConversation) {
        await onLaunchConversation(result.conversationId);
        return;
      }
      const resolvedInsert = resolveLocalizedText(result.i18nInsertText, language, result.insertText ?? "");
      const handledInsert = Boolean(resolvedInsert && onInsertText);
      if (resolvedInsert && onInsertText) {
        onInsertText(resolvedInsert, result.insertMode ?? "append");
      }
      const message = resolveLocalizedText(result.i18nMessage, language, result.message);
      if (message || !handledInsert) {
        showToast({
          kind: result.kind === "warning" ? "info" : result.kind,
          message: message || undefined,
          title: contribution.title,
        });
      }
    } catch (error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t) || undefined,
        title: contribution.title,
      });
    } finally {
      setRunning(false);
    }
  };

  return { canRun, run, running };
}
