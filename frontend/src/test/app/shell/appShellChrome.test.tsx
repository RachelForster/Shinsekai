import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BottomBar } from "../../../app/shell/BottomBar";
import { MobileBottomNav } from "../../../app/shell/MobileBottomNav";
import { SidebarNav } from "../../../app/shell/SidebarNav";
import { TopBar } from "../../../app/shell/TopBar";
import { I18nProvider } from "../../../shared/i18n";

const queryMocks = vi.hoisted(() => ({
  useAppUpdateInfo: vi.fn(),
  useIsFetching: vi.fn(),
  useIsMutating: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useIsFetching: queryMocks.useIsFetching,
  useIsMutating: queryMocks.useIsMutating,
}));

vi.mock("../../../app/shell/useAppUpdateInfo", () => ({
  useAppUpdateInfo: queryMocks.useAppUpdateInfo,
}));

function renderWithI18n(children: ReactNode, initialEntries = ["/settings/api"]) {
  return render(
    <I18nProvider language="zh_CN">
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={initialEntries}>
        {children}
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("app shell chrome", () => {
  beforeEach(() => {
    queryMocks.useAppUpdateInfo.mockReturnValue({ data: { version: "0.1.0" } });
    queryMocks.useIsFetching.mockReturnValue(0);
    queryMocks.useIsMutating.mockReturnValue(0);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ stargazers_count: 12 }),
        ok: true,
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders localized primary navigation and keeps what the shell puts at its foot", async () => {
    renderWithI18n(
      <SidebarNav>
        <button type="button">Foot</button>
      </SidebarNav>,
      ["/settings/plugins"],
    );

    expect(screen.getByRole("navigation", { name: "设置中心导航" })).toBeInTheDocument();
    expect(screen.getByText("基础设置")).toBeInTheDocument();
    expect(screen.getByText("扩展")).toBeInTheDocument();
    expect(screen.getByText("维护诊断")).toBeInTheDocument();
    expect(screen.queryByText("工作区")).not.toBeInTheDocument();
    const brand = screen.getByText("新世界").closest<HTMLElement>(".sidebar__brand")!;
    expect(await within(brand).findByRole("button", { name: "GitHub 仓库 · 12 stars" })).toHaveTextContent(
      /^GitHub12$/,
    );
    expect(await within(brand).findByText(/^v\d/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /GitHub/ })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "AI 服务" })).toHaveAttribute("href", "/settings/api");
    expect(screen.getByRole("link", { name: "插件管理" })).toHaveAttribute("href", "/settings/plugins");
    expect(screen.getByRole("link", { name: "聊天主题" })).toHaveAttribute(
      "href",
      "/settings/system/chat-themes/customize",
    );
    const primaryNav = screen.getByRole("navigation", { name: "设置中心导航" });
    const navChildren = Array.from(primaryNav.children).map((node) => node.textContent?.trim());
    const extensionsIndex = navChildren.indexOf("扩展");
    const maintenanceIndex = navChildren.indexOf("维护诊断");
    expect(navChildren.slice(extensionsIndex + 1, maintenanceIndex)).toEqual(["插件管理", "聊天主题"]);
    // Talking to characters comes first, what it runs on after that, and the guide with the logs last.
    expect(navChildren.slice(0, extensionsIndex)).toEqual([
      "聊天",
      "角色管理",
      "背景素材",
      "特效管理",
      "基础设置",
      "AI 服务",
      "程序设置",
    ]);
    expect(navChildren.slice(maintenanceIndex + 1)).toEqual(["新手引导", "运行日志"]);

    const foot = within(screen.getByRole("navigation", { name: "辅助导航" }));
    expect(foot.getByRole("button", { name: "Foot" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "API 用量" })).toBeNull();
  });

  it.each([
    ["/settings/system/chat-themes/customize", true, false],
    ["/settings/system/chat-themes", true, false],
    ["/settings/system", false, true],
  ])("highlights chat themes vs system settings cleanly on %s", async (route, chatThemesActive, systemActive) => {
    renderWithI18n(<SidebarNav />, [route]);
    await screen.findByRole("button", { name: "GitHub 仓库 · 12 stars" });

    const chatThemesLink = screen.getByRole("link", { name: "聊天主题" });
    const systemLink = screen.getByRole("link", { name: "程序设置" });
    if (chatThemesActive) {
      expect(chatThemesLink).toHaveClass("active");
    } else {
      expect(chatThemesLink).not.toHaveClass("active");
    }
    if (systemActive) {
      expect(systemLink).toHaveClass("active");
    } else {
      expect(systemLink).not.toHaveClass("active");
    }
  });

  it("links the top bar settings action to system settings", () => {
    renderWithI18n(<TopBar />);

    expect(screen.getByText("新世界")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "程序设置" })).toHaveAttribute("href", "/settings/system");
  });

  it("shows app version and prioritizes saving status over syncing status", () => {
    queryMocks.useAppUpdateInfo.mockReturnValue({ data: { version: "v0.2.0" } });
    queryMocks.useIsFetching.mockReturnValue(3);
    queryMocks.useIsMutating.mockReturnValue(1);

    render(
      <I18nProvider language="zh_CN">
        <BottomBar />
      </I18nProvider>,
    );

    expect(screen.getByText("By: 不二咲爱笑")).toBeInTheDocument();
    expect(screen.getByText("正在保存")).toBeInTheDocument();
    expect(screen.queryByText("正在同步")).not.toBeInTheDocument();
    expect(screen.getByText("v0.2.0")).toBeInTheDocument();
  });

  it("prefixes bare version strings and reports sync status", () => {
    queryMocks.useAppUpdateInfo.mockReturnValue({ data: { version: "0.3.0" } });
    queryMocks.useIsFetching.mockReturnValue(1);
    queryMocks.useIsMutating.mockReturnValue(0);

    render(
      <I18nProvider language="zh_CN">
        <BottomBar />
      </I18nProvider>,
    );

    expect(screen.getByText("正在同步")).toBeInTheDocument();
    expect(screen.getByText("v0.3.0")).toBeInTheDocument();
  });

  it("keeps the mobile bottom nav visible when toggling checkboxes or selects and hides only for text inputs", () => {
    const originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390, writable: true });

    try {
      renderWithI18n(
        <>
          <MobileBottomNav />
          <input aria-label="夜间模式" type="checkbox" />
          <select aria-label="语言">
            <option value="zh_CN">中文</option>
          </select>
          <input aria-label="接口地址" type="text" />
        </>,
      );

      const bottomNav = screen.getByRole("navigation", { name: "移动端底部导航" });
      const darkModeCheckbox = screen.getByRole("checkbox", { name: "夜间模式" });
      const languageSelect = screen.getByRole("combobox", { name: "语言" });
      const apiInput = screen.getByRole("textbox", { name: "接口地址" });

      expect(bottomNav).toHaveAttribute("data-keyboard-open", "false");

      act(() => {
        darkModeCheckbox.focus();
      });
      expect(bottomNav).toHaveAttribute("data-keyboard-open", "false");

      act(() => {
        languageSelect.focus();
      });
      expect(bottomNav).toHaveAttribute("data-keyboard-open", "false");

      act(() => {
        apiInput.focus();
      });
      expect(bottomNav).toHaveAttribute("data-keyboard-open", "true");

      act(() => {
        apiInput.blur();
      });
      expect(bottomNav).toHaveAttribute("data-keyboard-open", "false");
    } finally {
      if (originalInnerWidth) {
        Object.defineProperty(window, "innerWidth", originalInnerWidth);
      }
    }
  });
});
