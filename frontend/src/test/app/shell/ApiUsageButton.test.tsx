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

function renderShell(phone = false, path = "/settings/api") {
  vi.mocked(useIsPhoneViewport).mockReturnValue(phone);
  return render(
    <I18nProvider language="zh_CN">
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={[path]}>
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

  it("filters the global ledger by one combined cast without mixing in account balances", async () => {
    const sample = await createUsagePreviewPlatform().summary();
    const summary = vi.spyOn(getPlatform().usage, "summary").mockResolvedValue({
      ...sample,
      casts: [{ key: "pair", label: "Aki、Mika" }],
    });
    vi.spyOn(getPlatform().usage, "balances").mockResolvedValue({ balances: [], prefilled: [] });
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "API 用量" }));
    await screen.findByRole("option", { name: "Aki、Mika" });
    const scope = screen.getByRole("combobox", { name: "统计对象" });
    expect(scope).toHaveValue("");
    fireEvent.change(scope, { target: { value: "pair" } });
    await waitFor(() => expect(summary).toHaveBeenLastCalledWith({ since: startOfToday(), cast: "pair" }));
    fireEvent.click(screen.getByRole("tab", { name: "全部" }));
    await waitFor(() => expect(summary).toHaveBeenLastCalledWith({ since: 0, cast: "pair" }));
    fireEvent.change(scope, { target: { value: "" } });
    await waitFor(() => expect(summary).toHaveBeenLastCalledWith({ since: 0 }));
  });

  it("keeps lifetime spending visible when a new balance is entered in its own currency", async () => {
    const preview = createUsagePreviewPlatform();
    const sample = await preview.summary();
    const initial = {
      provider: "Gemini",
      amount: 70,
      currency: "USD",
      remaining: 65,
      spent: 5,
      totalSpent: 28.45,
      unpricedRequests: 0,
      setAt: 1,
    };
    vi.spyOn(getPlatform().usage, "summary").mockResolvedValue({ ...sample, prefilled: [initial] });
    vi.spyOn(getPlatform().usage, "balances").mockResolvedValue({ balances: [], prefilled: [initial] });
    const save = vi
      .spyOn(getPlatform().usage, "setPrefilledBalance")
      .mockResolvedValue({ prefilled: [{ ...initial, amount: 100, spent: 0, remaining: 100, setAt: 2 }] });
    renderShell(true, "/settings/system");
    fireEvent.click(screen.getByText("总用量"));
    const cumulative = await screen.findByText("累计花费");
    expect(cumulative.parentElement).toHaveTextContent("28.45");
    fireEvent.change(screen.getByLabelText("金额"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "手填余额" }));
    await waitFor(() => expect(screen.getByText("预估剩余").parentElement).toHaveTextContent("100"));
    expect(save).toHaveBeenCalledWith("Gemini", 100, "USD");
    expect(screen.getByText("累计花费").parentElement).toHaveTextContent("28.45");
    expect(screen.getByText("填写后消费").parentElement).toHaveTextContent("0");
  });

  it("requests only the active chat, across sessions, and skips account lookups", async () => {
    const sample = await createUsagePreviewPlatform().summary();
    const summary = vi.spyOn(getPlatform().usage, "summary").mockResolvedValue({ ...sample, castLabel: "Mika" });
    const balances = vi.spyOn(getPlatform().usage, "balances");
    render(
      <I18nProvider language="zh_CN">
        <UsageCostPanel currentChat initialRange="all" />
      </I18nProvider>,
    );
    expect(await screen.findByText("Mika")).toBeVisible();
    expect(summary).toHaveBeenCalledWith({ since: 0, scope: "chat" });
    expect(screen.queryByRole("combobox", { name: "统计对象" })).toBeNull();
    expect(balances).not.toHaveBeenCalled();
  });

  it.each(["/settings/system", "/settings/templates?tab=recent"])(
    "opens the global account ledger from the mobile header at %s",
    async (path) => {
      const preview = createUsagePreviewPlatform();
      const summary = vi.spyOn(getPlatform().usage, "summary").mockImplementation(preview.summary);
      vi.spyOn(getPlatform().usage, "balances").mockImplementation(preview.balances);
      renderShell(true, path);
      fireEvent.click(screen.getByText("总用量"));
      const dialog = within(await screen.findByRole("dialog"));
      await dialog.findByRole("table");
      expect(dialog.getByRole("combobox", { name: "统计对象" })).toHaveValue("");
      expect(summary).toHaveBeenLastCalledWith({ since: startOfToday() });
    },
  );

  it("preserves the back action when configuring a conversation", () => {
    renderShell(true, "/settings/templates?tab=new");
    expect(screen.queryByText("总用量")).toBeNull();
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
