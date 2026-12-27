import { NavLink, useLocation } from "react-router-dom";
import {
  Brush,
  Compass,
  FileImage,
  Github,
  Laptop,
  MessageCircle,
  Palette,
  Plug,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Star,
  UserRound,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { openExternal } from "../../entities/files/repository";
import { listPluginSidebarPages, pluginSidebarPagesQueryKey } from "../../entities/plugin/repository";
import { RuntimeModeDialog } from "../../features/runtime-mode/RuntimeModeDialog";
import type { MessageKey } from "../../shared/i18n";
import { useI18n, type FrontendLanguage } from "../../shared/i18n";
import { canConnectRemotePc, isDesktopOnlyFeaturesHidden, isRemotePcActive } from "../../shared/platform/runtimeTarget";
import { hasUseQueryExport, useOptionalQueryClient } from "../../shared/plugin/optionalQueryClient";
import { localizePluginSidebarPage } from "../../shared/plugin/pluginI18n";
import { renderPluginIcon } from "../../shared/plugin/pluginIcons";
import { useAppUpdateInfo } from "./useAppUpdateInfo";

const GITHUB_REPO_URL = "https://github.com/RachelForster/Shinsekai";
const GITHUB_REPO_API_URL = "https://api.github.com/repos/RachelForster/Shinsekai";

type SidebarLink = {
  end?: boolean;
  icon: typeof Settings;
  isActive?: (pathname: string) => boolean;
  labelKey: MessageKey;
  to: string;
};

/** What the app is for comes first; what it runs on comes after. */
const mainLinks = [
  { icon: MessageCircle, labelKey: "nav.template", to: "/settings/templates" },
  { icon: UserRound, labelKey: "nav.character", to: "/settings/characters" },
  { icon: FileImage, labelKey: "nav.background", to: "/settings/backgrounds" },
  { icon: Sparkles, labelKey: "nav.effects", to: "/settings/effects" },
] satisfies SidebarLink[];

const settingsLinks = [
  { icon: Settings, labelKey: "nav.api", to: "/settings/api" },
  { end: true, icon: SlidersHorizontal, labelKey: "nav.system", to: "/settings/system" },
] satisfies SidebarLink[];

const extensionLinks = [
  { end: true, icon: Plug, labelKey: "nav.plugins", to: "/settings/plugins" },
  {
    icon: Palette,
    isActive: (pathname) => pathname.startsWith("/settings/system/chat-themes"),
    labelKey: "nav.chatThemes",
    to: "/settings/system/chat-themes/customize",
  },
] satisfies SidebarLink[];

const maintenanceLinks = [
  { icon: Compass, labelKey: "nav.onboarding", to: "/settings/onboarding" },
  { icon: ScrollText, labelKey: "nav.logs", to: "/settings/logs" },
] satisfies SidebarLink[];

type SidebarNavProps = {
  /** What stands at the foot of the sidebar. */
  children?: ReactNode;
};

function formatStars(count: number) {
  return new Intl.NumberFormat(undefined, {
    compactDisplay: "short",
    maximumFractionDigits: count >= 1000 ? 1 : 0,
    notation: "compact",
  }).format(count);
}

function useGitHubStars() {
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    if (typeof fetch !== "function") {
      return;
    }

    const controller = new AbortController();
    fetch(GITHUB_REPO_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        if (data && typeof data === "object" && "stargazers_count" in data) {
          const value = Number(data.stargazers_count);
          if (Number.isFinite(value)) {
            setStars(value);
          }
        }
      })
      .catch(() => {
        // Keep the repository link visible even when offline or rate-limited.
      });

    return () => controller.abort();
  }, []);

  return stars;
}

function SidebarPluginPagesLoaded({ language }: { language: FrontendLanguage }) {
  const sidebarPagesQuery = useQuery({
    queryFn: () => listPluginSidebarPages(),
    queryKey: pluginSidebarPagesQueryKey,
    retry: false,
    staleTime: 30_000,
  });
  const pluginSidebarPages = (sidebarPagesQuery.data ?? []).map((item) => localizePluginSidebarPage(item, language));

  return (
    <>
      {pluginSidebarPages.map((page) => {
        const to = `/settings/plugins/${encodeURIComponent(page.pluginId)}/${encodeURIComponent(page.pageId)}`;
        const label = page.navLabel || page.title;
        return (
          <NavLink
            className="sidebar__link"
            data-plugin-id={page.pluginId}
            data-plugin-page={page.pageId}
            key={`${page.pluginId}:${page.pageId}`}
            title={label}
            to={to}
          >
            {renderPluginIcon(page.navIcon, "sidebar__icon")}
            <span className="sidebar__link-label">{label}</span>
          </NavLink>
        );
      })}
    </>
  );
}

function SidebarPluginPages({ language, standaloneActive }: { language: FrontendLanguage; standaloneActive: boolean }) {
  const queryClient = useOptionalQueryClient();
  if (standaloneActive || !queryClient || !hasUseQueryExport() || typeof listPluginSidebarPages !== "function") {
    return null;
  }
  return <SidebarPluginPagesLoaded language={language} />;
}

export function SidebarNav({ children }: SidebarNavProps) {
  const { language, t } = useI18n();
  const location = useLocation();
  const hideDesktopOnly = isDesktopOnlyFeaturesHidden();
  const showRuntimeModeControl = canConnectRemotePc();
  const [runtimeDialogOpen, setRuntimeDialogOpen] = useState(false);

  const visibleExtensionLinks = hideDesktopOnly
    ? extensionLinks.filter((link) => link.to !== "/settings/plugins")
    : extensionLinks;
  const visibleMaintenanceLinks = hideDesktopOnly ? [] : maintenanceLinks;

  const versionQuery = useAppUpdateInfo();
  const rawVersion = versionQuery.data?.version?.trim() ?? "";
  const version = rawVersion ? (rawVersion.toLowerCase().startsWith("v") ? rawVersion : `v${rawVersion}`) : "";
  const stars = useGitHubStars();
  const githubLabel = [t("nav.githubRepo"), stars == null ? "" : t("nav.githubStars", { count: formatStars(stars) })]
    .filter(Boolean)
    .join(" · ");

  const runtimeModeLabel = isRemotePcActive() ? t("ops.runtime.tabRemoteActive") : t("nav.runtimeMode");

  const renderSidebarLink = (link: SidebarLink) => {
    const Icon = link.icon;
    const label = t(link.labelKey);
    const activeOverride = link.isActive ? link.isActive(location.pathname) : undefined;
    return (
      <NavLink
        className={({ isActive }) =>
          ["sidebar__link", (activeOverride ?? isActive) ? "active" : ""].filter(Boolean).join(" ")
        }
        end={link.end}
        key={link.to}
        title={label}
        to={link.to}
      >
        <Icon aria-hidden className="sidebar__icon" />
        <span className="sidebar__link-label">{label}</span>
      </NavLink>
    );
  };

  return (
    <>
      <aside className="sidebar">
        <div className="sidebar__brand">
          <div aria-hidden className="sidebar__brand-mark">
            <Brush className="sidebar__icon" />
          </div>
          <div className="sidebar__brand-text">
            <p className="sidebar__brand-title">{t("app.title")}</p>
            <div className="sidebar__brand-meta">
              {version ? <span>{version}</span> : null}
              <button
                aria-label={githubLabel}
                className="sidebar__github"
                onClick={() => openExternal(GITHUB_REPO_URL)}
                title={githubLabel}
                type="button"
              >
                <Github aria-hidden />
                <span>{t("nav.github")}</span>
                {stars == null ? null : (
                  <span className="sidebar__github-stars">
                    <Star aria-hidden />
                    {formatStars(stars)}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
        <nav aria-label={t("nav.settingsCenter")} className="sidebar__nav">
          {mainLinks.map(renderSidebarLink)}
          <div className="sidebar__section-label">{t("nav.groupSettings")}</div>
          {settingsLinks.map(renderSidebarLink)}
          {visibleExtensionLinks.length > 0 ? (
            <>
              <div className="sidebar__section-label">{t("nav.groupExtensions")}</div>
              {visibleExtensionLinks.map(renderSidebarLink)}
              <SidebarPluginPages language={language} standaloneActive={hideDesktopOnly} />
            </>
          ) : null}
          {visibleMaintenanceLinks.length > 0 ? (
            <>
              <div className="sidebar__section-label">{t("nav.groupMaintenance")}</div>
              {visibleMaintenanceLinks.map(renderSidebarLink)}
            </>
          ) : null}
        </nav>
        <div className="sidebar__spacer" />
        <nav aria-label={t("nav.secondary")} className="sidebar__nav sidebar__nav--secondary">
          {showRuntimeModeControl ? (
            <button
              className="sidebar__link sidebar__link--button"
              onClick={() => setRuntimeDialogOpen(true)}
              title={runtimeModeLabel}
              type="button"
            >
              <Laptop aria-hidden className="sidebar__icon" />
              <span className="sidebar__link-label">{runtimeModeLabel}</span>
            </button>
          ) : null}
          {children}
        </nav>
      </aside>
      {runtimeDialogOpen ? (
        <RuntimeModeDialog onClose={() => setRuntimeDialogOpen(false)} open={runtimeDialogOpen} />
      ) : null}
    </>
  );
}
