import { getPlatform } from "../../shared/platform/platform";
import type { TaskProgressOptions } from "../../shared/platform/types";
import type {
  AppUpdateRefKind,
  AppUpdateResult,
  PluginActionRunContext,
  PluginConfigActionResult,
  PluginConfigSaveResult,
  McpConfig,
  McpToolPreview,
  PluginInstallInput,
  PluginManifest,
  PluginSectionActionResult,
  PluginSectionQuery,
  PluginSectionSaveResult,
  PluginSubmissionInput,
  PluginUIDetail,
} from "./types";

export const pluginCatalogQueryKey = ["plugins", "catalog"] as const;
export const pluginLoadStatusQueryKey = ["plugins", "status"] as const;
export const pluginsQueryKey = ["plugins"] as const;
export const pluginSessionBehaviorsQueryKey = ["plugins", "session-behaviors"] as const;
export const pluginSidebarPagesQueryKey = ["plugins", "sidebar-pages"] as const;
export const pluginSlotContributionsQueryKey = ["plugins", "slot-contributions"] as const;
export const mcpConfigQueryKey = ["plugins", "mcp", "config"] as const;

function canonicalizeSectionExtra(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeSectionExtra(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const next = (value as Record<string, unknown>)[key];
      if (next !== undefined) {
        out[key] = canonicalizeSectionExtra(next);
      }
    }
    return out;
  }
  return value;
}

export function serializeSectionExtra(extra?: Record<string, unknown>): string {
  if (!extra) {
    return "";
  }
  const normalized = canonicalizeSectionExtra(extra) as Record<string, unknown>;
  if (!Object.keys(normalized).length) {
    return "";
  }
  return JSON.stringify(normalized);
}

export function pluginPageSectionsQueryKey(
  page: string,
  entityType?: string,
  entityId?: string,
  locale?: string,
  extra?: Record<string, unknown>,
) {
  return [
    "plugins",
    "sections",
    page,
    entityType ?? "",
    entityId ?? "",
    locale ?? "",
    serializeSectionExtra(extra),
  ] as const;
}

export function pluginUiQueryKey(id: string) {
  return ["plugins", "ui", id] as const;
}

export function listPlugins() {
  return getPlatform().plugins.list();
}

export function listPluginSidebarPages() {
  return getPlatform().plugins.listSidebarPages();
}

export function listPluginPageSections(query: PluginSectionQuery) {
  return getPlatform().plugins.listPageSections(query);
}

export function savePluginSectionValues(
  pluginId: string,
  sectionId: string,
  values: Record<string, unknown>,
  context?: PluginActionRunContext,
): Promise<PluginSectionSaveResult> {
  return getPlatform().plugins.savePageSectionValues(pluginId, sectionId, values, context);
}

export function runPluginSectionAction(
  pluginId: string,
  sectionId: string,
  actionId: string,
  values: Record<string, unknown>,
  context?: PluginActionRunContext,
): Promise<PluginSectionActionResult> {
  return getPlatform().plugins.runPageSectionAction(pluginId, sectionId, actionId, values, context);
}

export function getPluginLoadStatus() {
  return getPlatform().plugins.status();
}

export function listPluginSessionBehaviors() {
  return getPlatform().plugins.listSessionBehaviors();
}

export function listPluginSlotContributions() {
  return getPlatform().plugins.listSlotContributions();
}

export function runPluginSlotContribution(pluginId: string, contributionId: string, context?: PluginActionRunContext) {
  return getPlatform().plugins.runSlotContribution(pluginId, contributionId, context);
}

export function getPluginUiDetail(id: string): Promise<PluginUIDetail> {
  return getPlatform().plugins.getUi(id);
}

export function savePluginUiConfig(
  id: string,
  pageId: string,
  values: Record<string, unknown>,
): Promise<PluginConfigSaveResult> {
  return getPlatform().plugins.saveUiConfig(id, pageId, values);
}

export function runPluginUiAction(
  id: string,
  pageId: string,
  actionId: string,
  values: Record<string, unknown>,
): Promise<PluginConfigActionResult> {
  return getPlatform().plugins.runUiAction(id, pageId, actionId, values);
}

export function listPluginCatalog() {
  return getPlatform().plugins.catalog();
}

export function listRepoTags(repo: string) {
  return getPlatform().plugins.repoTags(repo);
}

export function scanLocalPlugin(path: string) {
  return getPlatform().plugins.scanLocal({ path });
}

export function validatePluginSubmission(input: PluginSubmissionInput) {
  return getPlatform().plugins.validateSubmission(input);
}

export function buildPluginSubmissionIssueUrl(input: PluginSubmissionInput) {
  return getPlatform().plugins.buildSubmissionIssueUrl(input);
}

export function copyPluginSubmissionJson(input: PluginSubmissionInput) {
  return getPlatform().plugins.copySubmissionJson(input);
}

export function getAppUpdateInfo() {
  return getPlatform().plugins.appUpdateInfo();
}

export function listAppUpdateTags() {
  return getPlatform().plugins.appUpdateTags();
}

export function runAppUpdate(
  input: { refKind: AppUpdateRefKind; tagName?: string },
  options?: TaskProgressOptions<AppUpdateResult>,
) {
  return getPlatform().plugins.appUpdateRun(input, options);
}

export function setPluginEnabled(id: string, enabled: boolean) {
  return getPlatform().plugins.setEnabled(id, enabled);
}

export function uninstallPlugin(id: string) {
  return getPlatform().plugins.uninstall(id);
}

export function installPlugin(input: PluginInstallInput | string, options?: TaskProgressOptions<PluginManifest>) {
  return getPlatform().plugins.install(input, options);
}

export function getMcpConfig() {
  return getPlatform().mcp.getConfig();
}

export function openMcpConfigFile() {
  return getPlatform().mcp.openConfigFile();
}

export function previewMcpTools(config: McpConfig, options?: TaskProgressOptions<McpToolPreview[]>) {
  return getPlatform().mcp.previewTools(config, options);
}

export function saveAndApplyMcpConfig(config: McpConfig, options?: TaskProgressOptions<McpConfig>) {
  return getPlatform().mcp.saveAndApply(config, options);
}
