import { QueryClientContext, useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import {
  listPluginPageSections,
  pluginPageSectionsQueryKey,
  runPluginSectionAction,
  savePluginSectionValues,
  serializeSectionExtra,
} from "../../entities/plugin/repository";
import { useOptionalI18n } from "../i18n";
import type { PluginActionRunContext, PluginConfigAction, PluginSectionContribution } from "../platform/types";
import { AlertDialog, AsyncButton, SchemaDrivenForm, type PageSectionDescriptor, useOptionalToast } from "../ui";

const FALLBACK_QUERY_CLIENT_CONTEXT = createContext<QueryClient | undefined>(undefined);
import {
  pluginConfigGroupsToFormGroups,
  pluginConfigInitialValues,
  type PluginConfigDraft,
} from "./pluginConfigSchema";
import { localizePluginSection, resolveLocalizedText } from "./pluginI18n";
import { hasUseQueryExport, useOptionalQueryClient } from "./optionalQueryClient";
import { PluginIframeHost } from "./PluginIframeHost";
import { invalidatePluginRefreshTargets } from "./pluginRefresh";

export interface UsePluginPageSectionsOptions {
  enabled?: boolean;
  entityId?: string;
  entityType?: string;
  extra?: Record<string, unknown>;
  page: string;
}

export function pluginSectionDomId(section: Pick<PluginSectionContribution, "id" | "pluginId">): string {
  const safePlugin = section.pluginId.replace(/[^A-Za-z0-9_-]+/g, "-");
  const safeId = section.id.replace(/[^A-Za-z0-9_-]+/g, "-");
  return `plugin-section-${safePlugin}-${safeId}`;
}

export function usePluginPageSections({
  enabled = true,
  entityId,
  entityType,
  extra,
  page,
}: UsePluginPageSectionsOptions): PluginSectionContribution[] {
  const { language } = useOptionalI18n();
  const hasApi = typeof listPluginPageSections === "function";
  const extraKey =
    typeof serializeSectionExtra === "function"
      ? serializeSectionExtra(extra)
      : extra && Object.keys(extra).length
        ? JSON.stringify(extra)
        : "";
  const queryKey =
    typeof pluginPageSectionsQueryKey === "function"
      ? pluginPageSectionsQueryKey(page, entityType, entityId, language, extra)
      : (["plugins", "sections", page, entityType ?? "", entityId ?? "", language, extraKey] as const);

  const query = useQuery({
    enabled: enabled && hasApi && Boolean(page),
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey;
      if (!Array.isArray(prevKey) || prevKey.length < 7) {
        return undefined;
      }
      return prevKey[0] === "plugins" &&
        prevKey[1] === "sections" &&
        prevKey[2] === page &&
        prevKey[3] === (entityType ?? "") &&
        prevKey[4] === (entityId ?? "") &&
        prevKey[6] === extraKey
        ? previousData
        : undefined;
    },
    queryFn: () => listPluginPageSections({ entityId, entityType, extra, locale: language, page }),
    queryKey,
    retry: false,
    staleTime: 30_000,
  });

  const activeBehaviorId = typeof extra?.behaviorId === "string" ? extra.behaviorId.trim() : "";
  return useMemo(
    () =>
      (query.data ?? [])
        .filter(
          (item) =>
            !item.behaviorIds?.length || (activeBehaviorId !== "" && item.behaviorIds.includes(activeBehaviorId)),
        )
        .map((item) => localizePluginSection(item, language)),
    [activeBehaviorId, language, query.data],
  );
}

function SchemaPluginSection({
  compact = false,
  context,
  id,
  section,
}: {
  compact?: boolean;
  context?: PluginActionRunContext;
  id: string;
  section: PluginSectionContribution;
}) {
  const queryClient = useContext(QueryClientContext ?? FALLBACK_QUERY_CLIENT_CONTEXT);
  const { language, t } = useOptionalI18n();
  const { showToast } = useOptionalToast();
  const formGroups = useMemo(() => pluginConfigGroupsToFormGroups(section.schema ?? []), [section.schema]);
  const sectionIdentity = `${section.pluginId}\0${section.page}\0${section.id}\0${context?.entityType ?? ""}\0${context?.entityId ?? ""}`;
  const serverValues = useMemo(() => pluginConfigInitialValues(section), [section]);
  const serverSignature = useMemo(() => JSON.stringify(serverValues), [serverValues]);
  const [draft, setDraft] = useState<PluginConfigDraft>(() => serverValues);
  const [dirty, setDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<PluginConfigAction | null>(null);
  const identityRef = useRef(sectionIdentity);
  const serverSignatureRef = useRef(serverSignature);

  useEffect(() => {
    if (identityRef.current !== sectionIdentity) {
      identityRef.current = sectionIdentity;
      serverSignatureRef.current = serverSignature;
      setDraft(serverValues);
      setDirty(false);
      return;
    }
    if (!dirty && serverSignatureRef.current !== serverSignature) {
      serverSignatureRef.current = serverSignature;
      setDraft(serverValues);
    }
  }, [dirty, sectionIdentity, serverSignature, serverValues]);

  const resolvedContext: PluginActionRunContext = {
    ...context,
    locale: context?.locale ?? language,
    page: section.page || context?.page,
  };
  const sectionQueryPrefix = [
    "plugins",
    "sections",
    section.page,
    resolvedContext.entityType ?? "",
    resolvedContext.entityId ?? "",
  ] as const;

  const saveMutation = useMutation({
    mutationFn: () => savePluginSectionValues(section.pluginId, section.id, draft, resolvedContext),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("plugin.section.saveFailed"),
        title: section.title,
      });
    },
    onSuccess(result) {
      if (result.section) {
        const nextValues = pluginConfigInitialValues(result.section);
        serverSignatureRef.current = JSON.stringify(nextValues);
        setDraft(nextValues);
      }
      setDirty(false);
      if (queryClient) {
        void queryClient.invalidateQueries({ queryKey: sectionQueryPrefix });
        invalidatePluginRefreshTargets(queryClient, result.refresh);
      }
      const message = resolveLocalizedText(result.i18nMessage, language, result.message) || t("plugin.section.saved");
      showToast({
        kind: result.kind === "warning" ? "info" : result.kind,
        message,
        title: section.title,
      });
    },
  });

  const actionMutation = useMutation({
    mutationFn: (action: PluginConfigAction) =>
      runPluginSectionAction(section.pluginId, section.id, action.id, draft, resolvedContext),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("plugin.section.saveFailed"),
        title: section.title,
      });
    },
    onSuccess(result) {
      if (result.section) {
        const nextValues = pluginConfigInitialValues(result.section);
        serverSignatureRef.current = JSON.stringify(nextValues);
        setDraft(nextValues);
        setDirty(false);
      }
      if (queryClient) {
        void queryClient.invalidateQueries({ queryKey: sectionQueryPrefix });
        invalidatePluginRefreshTargets(queryClient, result.refresh);
      }
      const message = resolveLocalizedText(result.i18nMessage, language, result.message);
      showToast({
        kind: result.kind === "warning" ? "info" : result.kind,
        message: message || undefined,
        title: section.title,
      });
    },
  });

  const actions = (section.actions ?? []).filter((action) => action.id);
  const canSave = section.canSave !== false;

  return (
    <section
      className={
        compact
          ? "section page-section-anchor plugin-section-card plugin-section-card--compact"
          : "section page-section-anchor plugin-section-card"
      }
      data-plugin-id={section.pluginId}
      data-plugin-section={section.id}
      id={id}
    >
      <div className="section__header">
        <div>
          <h2 className="section__title">{section.title}</h2>
          {section.description ? <p className="section__description">{section.description}</p> : null}
        </div>
      </div>
      {formGroups.length ? (
        <SchemaDrivenForm
          groups={formGroups}
          onChange={(nextDraft) => {
            setDraft(nextDraft);
            setDirty(true);
          }}
          value={draft}
        />
      ) : null}
      {actions.length || canSave ? (
        <div className="plugin-section-card__footer">
          {actions.map((action) => (
            <AsyncButton
              key={action.id}
              loading={actionMutation.isPending && actionMutation.variables?.id === action.id}
              onClick={() => {
                if (action.confirm) {
                  setPendingAction(action);
                } else {
                  actionMutation.mutate(action);
                }
              }}
              tooltip={action.description || undefined}
              variant={action.variant}
            >
              {action.label}
            </AsyncButton>
          ))}
          {canSave ? (
            <AsyncButton
              icon={<Save aria-hidden className="button__icon" />}
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              variant="primary"
            >
              {t("plugin.section.save")}
            </AsyncButton>
          ) : null}
        </div>
      ) : null}
      {pendingAction ? (
        <AlertDialog
          body={pendingAction.confirm ?? ""}
          cancelLabel={t("common.cancel")}
          confirmLabel={t("common.confirm")}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => {
            actionMutation.mutate(pendingAction);
            setPendingAction(null);
          }}
          open
          title={pendingAction.label}
        />
      ) : null}
    </section>
  );
}

function IframePluginSection({
  context,
  id,
  section,
}: {
  context?: PluginActionRunContext;
  id: string;
  section: PluginSectionContribution;
}) {
  const { t } = useOptionalI18n();
  return (
    <section
      className="section page-section-anchor plugin-section-frame-card"
      data-plugin-id={section.pluginId}
      data-plugin-section={section.id}
      id={id}
    >
      {section.title || section.description ? (
        <div className="section__header">
          <div>
            <h2 className="section__title">{section.title}</h2>
            {section.description ? <p className="section__description">{section.description}</p> : null}
          </div>
        </div>
      ) : null}
      {section.frontendUrl ? (
        <PluginIframeHost
          className="plugin-section__frame"
          context={context}
          frontendUrl={section.frontendUrl}
          maxHeight={section.maxHeight}
          minHeight={section.minHeight}
          pluginId={section.pluginId}
          slot={section.slot}
          surface="section"
          title={section.title}
        />
      ) : (
        <p className="inline-status">{t("plugin.section.unavailable")}</p>
      )}
    </section>
  );
}

export interface ToPageSectionDescriptorsOptions<TSlot extends string> {
  context?: PluginActionRunContext;
  defaultSlot?: TSlot;
  orderBase?: number;
  preserveDeclaredSlot?: boolean;
}

export function toPageSectionDescriptors<TCtx, TSlot extends string = "body">(
  sections: readonly PluginSectionContribution[],
  options: ToPageSectionDescriptorsOptions<TSlot> = {},
): PageSectionDescriptor<TCtx, TSlot>[] {
  const orderBase = options.orderBase ?? 1000;
  return sections.map((section, index) => {
    const id = pluginSectionDomId(section);
    const slot = options.preserveDeclaredSlot ? ((section.slot as TSlot) ?? options.defaultSlot) : options.defaultSlot;
    const renderSection = ({ id: sectionId }: { id: string }) =>
      section.renderer === "iframe" ? (
        <IframePluginSection context={options.context} id={sectionId} section={section} />
      ) : (
        <SchemaPluginSection context={options.context} id={sectionId} section={section} />
      );
    return {
      Component: renderSection,
      id,
      navLabel: section.navLabel || section.title,
      order: orderBase + section.order * 10 + index,
      render: renderSection,
      slot,
    };
  });
}

export function usePluginPageSectionDescriptors<TCtx, TSlot extends string = "body">(
  query: UsePluginPageSectionsOptions,
  options: ToPageSectionDescriptorsOptions<TSlot> = {},
): PageSectionDescriptor<TCtx, TSlot>[] {
  const sections = usePluginPageSections(query);
  const contextJson = JSON.stringify(options.context ?? {});
  return useMemo(
    () =>
      toPageSectionDescriptors<TCtx, TSlot>(sections, {
        ...options,
        context: contextJson ? (JSON.parse(contextJson) as PluginActionRunContext) : undefined,
      }),
    [contextJson, options.defaultSlot, options.orderBase, options.preserveDeclaredSlot, sections],
  );
}

export interface PluginInlineSectionsProps {
  className?: string;
  compact?: boolean;
  context?: PluginActionRunContext;
  enabled?: boolean;
  entityId?: string;
  entityType?: string;
  extra?: Record<string, unknown>;
  page: string;
  slot?: string;
}

function PluginInlineSectionsInner({
  className = "",
  compact = false,
  context,
  enabled = true,
  entityId,
  entityType,
  extra,
  page,
  slot,
}: PluginInlineSectionsProps) {
  const sections = usePluginPageSections({ enabled, entityId, entityType, extra, page });
  const filtered = useMemo(
    () =>
      sections
        .filter((section) => (slot ? section.slot === slot : true))
        .slice()
        .sort((left, right) => left.order - right.order || left.title.localeCompare(right.title)),
    [sections, slot],
  );
  if (!filtered.length) {
    return null;
  }
  const sectionContext: PluginActionRunContext = {
    ...context,
    entityId: context?.entityId ?? entityId,
    entityType: context?.entityType ?? entityType,
    extra: context?.extra ?? extra,
    page,
  };
  return (
    <div className={`plugin-inline-sections ${compact ? "plugin-inline-sections--compact" : ""} ${className}`.trim()}>
      {filtered.map((section) => {
        const domId = pluginSectionDomId(section);
        return section.renderer === "iframe" ? (
          <IframePluginSection context={sectionContext} id={domId} key={domId} section={section} />
        ) : (
          <SchemaPluginSection compact={compact} context={sectionContext} id={domId} key={domId} section={section} />
        );
      })}
    </div>
  );
}

export function PluginInlineSections(props: PluginInlineSectionsProps) {
  const queryClient = useOptionalQueryClient();
  if (!queryClient || !hasUseQueryExport()) {
    return null;
  }
  return <PluginInlineSectionsInner {...props} />;
}
