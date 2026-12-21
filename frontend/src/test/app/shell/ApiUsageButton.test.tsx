import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MobileTopAppBar } from "../../../app/shell/MobileTopAppBar";
import { SidebarNav } from "../../../app/shell/SidebarNav";
import { UsageCostPanel } from "../../../features/chat-stage/components/UsageCostPanel";
import { startOfToday } from "../../../features/chat-stage/components/usageCostFormat";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";
import { createUsagePreviewPlatform } from "../../../shared/platform/slices/usagePreviewPlatform";

vi.mock("../../../app/shell/useAppUpdateInfo", () => ({ useAppUpdateInfo: () => ({}) }));
vi.mock("../../../shared/hooks/useIsPhoneViewport", () => ({ useIsPhoneViewport: vi.fn() }));

function renderShell(phone = false) {
  vi.mocked(useIsPhoneViewport).mockReturnValue(phone);
  return render(
    <I18nProvider language="zh_CN">
      <MemoryRouter
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        initialEntries={["/settings/api"]}
      >
        {phone ? (
          <MobileTopAppBar outletRef={createRef<HTMLElement>()} />
        ) : (
          <SidebarNav assistantOpen={false} onAssistantToggle={vi.fn()} />
        )}
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("API usage outside chat", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads today's figures only on demand, changes range and stops polling on close", async () => {
    const preview = createUsagePreviewPlatform();
    const summary = vi.spyOn(getPlatform().usage, "summary").mockImplementation(preview.summary);
    const balances = vi.spyOn(getPlatform().usage, "balances").mockImplementation(preview.balances);
    const clear = vi.spyOn(window, "clearInterval");
    const interval = vi.spyOn(window, "setInterval");
    renderShell();
    expect(summary).not.toHaveBeenCalled();
    expect(balances).not.toHaveBeenCalled();

    const trigger = screen.getByRole("button", { name: "API 用量" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "实际用量与费用" }));
    await dialog.findByRole("table");
    expect(dialog.getByRole("tab", { selected: true })).toHaveTextContent("今日");
    expect(summary).toHaveBeenCalledWith({ since: startOfToday() });
    expect(balances).toHaveBeenCalledTimes(1);
    expect(dialog.queryByText(/当前上下文占用/)).not.toBeInTheDocument();

    fireEvent.click(dialog.getByRole("tab", { name: "全部" }));
    await waitFor(() => expect(summary).toHaveBeenLastCalledWith({ since: 0 }));
    const timer = interval.mock.calls.map(([, delay]) => delay).lastIndexOf(5000);
    expect(timer).toBeGreaterThanOrEqual(0);
    fireEvent.keyDown(dialog.getByRole("button", { name: "关闭" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(clear).toHaveBeenCalledWith(interval.mock.results[timer].value);
    expect(trigger).toHaveFocus();
  });

  it("opens the same dialog from the phone API page and shows an empty interval", async () => {
    const sample = await createUsagePreviewPlatform().summary();
    vi.spyOn(getPlatform().usage, "summary").mockResolvedValue({ ...sample, rows: [] });
    vi.spyOn(getPlatform().usage, "balances").mockResolvedValue({ balances: [], prefilled: [] });
    renderShell(true);
    fireEvent.click(screen.getByRole("button", { name: "API 用量" }));
    expect(await screen.findByText(/还没有用量记录/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("never labels a previous total as a different range if the new request fails", async () => {
    const preview = createUsagePreviewPlatform();
    const summary = vi.spyOn(getPlatform().usage, "summary").mockImplementation(preview.summary);
    vi.spyOn(getPlatform().usage, "balances").mockImplementation(preview.balances);
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "API 用量" }));
    await screen.findByRole("table");
    summary.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("tab", { name: "全部" }));
    expect(await screen.findByText(/用量更新失败/)).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "今日" }));
    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.queryByText(/用量更新失败/)).not.toBeInTheDocument();
  });

  it("does not show sample bills on a standalone device", async () => {
    const summary = vi.spyOn(getPlatform().usage, "summary");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(true);
    renderShell(true);
    fireEvent.click(screen.getByRole("button", { name: "API 用量" }));
    expect(await screen.findByText(/独立模式暂不提供/)).toBeVisible();
    expect(summary).not.toHaveBeenCalled();
  });

  it("keeps the original in-chat heading and measures the session from window startup", async () => {
    const summary = vi.spyOn(getPlatform().usage, "summary").mockImplementation(createUsagePreviewPlatform().summary);
    vi.spyOn(getPlatform().usage, "balances").mockResolvedValue({ balances: [], prefilled: [] });
    await act(async () => {
      render(
        <I18nProvider language="zh_CN">
          <UsageCostPanel />
        </I18nProvider>,
      );
    });
    expect(screen.getByRole("heading", { name: "实际用量与费用" })).toBeVisible();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("本次");
    expect(summary).toHaveBeenCalledWith({ since: performance.timeOrigin / 1000 });
  });
});
