/// <reference types="vitest/jsdom" />

import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as perceptionRepo from "../../../entities/perception/repository";
import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import { ScreenSharePreflightDialog } from "../../../features/chat-stage/components/ScreenSharePreflightDialog";
import { canStartStoppedLocalServer } from "../../../features/chat-stage/hooks/screenSharePreflightPolicy";
import {
  type PerceptionPreflightMode,
  useScreenSharePreflight,
} from "../../../features/chat-stage/hooks/useScreenSharePreflight";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type {
  PerceptionHealthProbe,
  PerceptionLocalServerStatus,
  PerceptionStatusResponse,
  TaskSnapshot,
  TaskStatus,
} from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

vi.mock("../../../shared/plugin/PluginSlot", () => ({ PluginSlot: () => null }));

const makeServer = (o: Partial<PerceptionLocalServerStatus> = {}): PerceptionLocalServerStatus => ({
  baseUrl: "http://127.0.0.1:8091/v1",
  detectedPythonPath: "runtime/python.exe",
  error: "",
  logs: [],
  managed: false,
  model: "Qwen/Qwen3-VL-2B-Instruct",
  pid: null,
  pythonPath: "runtime/python.exe",
  running: false,
  starting: false,
  state: "stopped",
  ...o,
});

const makeHealth = (o: Partial<PerceptionHealthProbe> = {}): PerceptionHealthProbe => ({
  baseUrl: "http://127.0.0.1:8091/v1",
  configuredModel: "Qwen/Qwen3-VL-2B-Instruct",
  modelPresent: true,
  models: ["Qwen/Qwen3-VL-2B-Instruct"],
  ok: true,
  ...o,
});

const makeStatus = (o: Partial<PerceptionStatusResponse> = {}): PerceptionStatusResponse => ({
  chatSessionActive: true,
  config: {
    baseUrl: "http://127.0.0.1:8091/v1",
    diffThreshold: 0.035,
    enabled: false,
    frameMaxSide: 512,
    intervalSec: 2,
    model: "Qwen/Qwen3-VL-2B-Instruct",
    proactiveCooldownSec: 25,
    proactiveEnabled: true,
    reflexCooldownSec: 4,
    reflexEnabled: true,
    salienceThreshold: 0.85,
  },
  ingestUrl: "http://127.0.0.1:8787/api/perception/ingest",
  localServer: makeServer(),
  runtime: null,
  setup: { downloadable: true, modelCached: true, pythonPath: "runtime/python.exe", status: "ready" },
  ...o,
});

function HookHarness({
  mode = "screen_share",
  onStartSharing,
}: {
  mode?: PerceptionPreflightMode;
  onStartSharing: (mode?: PerceptionPreflightMode) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const preflight = useScreenSharePreflight({
    mode,
    onOpenChange: setOpen,
    onStartSharing,
    open,
    screenShareStarting: false,
    screenSharing: false,
    sessionClosed: false,
  });
  return (
    <I18nProvider language="zh_CN">
      <button onClick={() => void preflight.openAndCheck()} type="button">
        触发共享屏幕
      </button>
      <ScreenSharePreflightDialog
        errorDetail={preflight.errorDetail}
        errorKind={preflight.errorKind}
        health={preflight.health}
        localServer={preflight.localServer}
        mode={mode}
        onCancel={preflight.close}
        onPrepareAndStart={() => void preflight.prepareAndStart()}
        onProceedToShare={preflight.proceedToShare}
        onRetry={() => void preflight.retry()}
        open={open}
        phase={preflight.phase}
        setup={preflight.setup}
        setupTask={preflight.setupTask}
        status={preflight.status}
      />
    </I18nProvider>
  );
}

const baseProps = {
  errorDetail: "",
  errorKind: null,
  health: null,
  localServer: null,
  onCancel: () => {},
  onPrepareAndStart: () => {},
  onProceedToShare: () => {},
  onRetry: () => {},
  open: true,
  phase: "checking" as const,
  setup: null,
  setupTask: null,
  status: null,
};

describe("ScreenSharePreflightDialog", () => {
  let originalMediaDevices: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia: vi.fn() } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalMediaDevices) Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });

  it("renders installDependency label when model is cached and setup_error details", () => {
    const onPrepareAndStart = vi.fn();
    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog
          {...baseProps}
          onPrepareAndStart={onPrepareAndStart}
          phase="setup_needed"
          setup={{ downloadable: true, modelCached: true, packageName: "rapidocr", status: "missing_dependency" }}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("缺少 rapidocr 等运行依赖")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "安装依赖" }));
    expect(onPrepareAndStart).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog
          {...baseProps}
          errorDetail="Python runtime missing"
          errorKind="setup_error"
          phase="error"
        />
      </I18nProvider>,
    );
    expect(screen.getByText("Python runtime missing")).toBeVisible();

    rerender(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog {...baseProps} errorDetail="" errorKind="unknown" phase="error" />
      </I18nProvider>,
    );
    expect(screen.getByText("检测实时反应服务失败")).toBeVisible();
  });

  it("renders download/verify task phases during installing and stays hidden when closed", () => {
    const makeTask = (phase: string, status: TaskStatus = "running"): TaskSnapshot => ({
      createdAt: 1,
      id: "t-model",
      kind: "model-download",
      logs: [],
      message: "working",
      phase,
      progress: 0.4,
      status,
      title: "download",
      updatedAt: 1,
    });

    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog {...baseProps} phase="installing" setupTask={makeTask("verify")} />
      </I18nProvider>,
    );
    expect(screen.getAllByText("正在校验感知模型…").length).toBeGreaterThan(0);

    rerender(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog {...baseProps} phase="installing" setupTask={makeTask("download")} />
      </I18nProvider>,
    );
    expect(screen.getAllByText("正在下载感知视觉模型…").length).toBeGreaterThan(0);

    rerender(
      <I18nProvider language="zh_CN">
        <ScreenSharePreflightDialog {...baseProps} open={false} />
      </I18nProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels in-flight check when dialog closes", async () => {
    let resolveCheck!: (value: PerceptionStatusResponse) => void;
    const statusSpy = vi.spyOn(perceptionRepo, "getPerceptionStatus").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const startSpy = vi.spyOn(perceptionRepo, "startPerceptionLocalServer");

    render(<HookHarness onStartSharing={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    expect(screen.getByRole("dialog")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    resolveCheck(makeStatus());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startSpy).not.toHaveBeenCalled();
    expect(statusSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["screen_share", "仅共享屏幕", "先选择共享窗口"],
    ["video_call", "直接开始视频", "先进入视频通话"],
  ] as const)("lets %s go ahead without the service in every phase but the check", (mode, skip, whileLoading) => {
    const buttons = (props: Partial<Parameters<typeof ScreenSharePreflightDialog>[0]>) => {
      const { unmount } = render(
        <I18nProvider language="zh_CN">
          <ScreenSharePreflightDialog {...baseProps} mode={mode} {...props} />
        </I18nProvider>,
      );
      const actions = document.querySelector<HTMLElement>(".screen-share-preflight__actions")!;
      const names = within(actions)
        .getAllByRole("button")
        .map((button) => button.textContent);
      unmount();
      return names;
    };

    expect(buttons({ phase: "checking" })).toEqual(["取消"]);
    expect(buttons({ phase: "starting" })).toContain(whileLoading);
    expect(buttons({ phase: "remote_only" })).toContain(skip);
    expect(buttons({ phase: "setup_needed" })).toContain(skip);
    expect(buttons({ errorKind: "unreachable", phase: "error" })).toContain(skip);
    expect(buttons({ errorKind: "check_timeout", phase: "error" })).toEqual(["重新检测", skip, "取消"]);
  });

  it("offers only cancel during a pending check and times out hung probes into error state", async () => {
    vi.useFakeTimers();
    let resolvePending!: (value: PerceptionStatusResponse) => void;
    vi.spyOn(perceptionRepo, "getPerceptionStatus").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePending = resolve;
        }),
    );
    const onStartSharing = vi.fn();

    render(<HookHarness onStartSharing={onStartSharing} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    expect(screen.queryByRole("button", { name: "仅共享屏幕" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    resolvePending(makeStatus({ health: makeHealth() }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onStartSharing).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_999);
    });
    expect(screen.queryByText("检测实时反应服务超时")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText("检测实时反应服务超时")).toBeVisible();
    expect(screen.getByRole("button", { name: "重新检测" })).toBeVisible();
    expect(screen.getByRole("button", { name: "仅共享屏幕" })).toBeVisible();

    resolvePending(makeStatus({ health: makeHealth() }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("检测实时反应服务超时")).toBeVisible();
    expect(onStartSharing).not.toHaveBeenCalled();
  });

  it("still allows a video call when the check times out every time", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
    vi.spyOn(perceptionRepo, "getPerceptionStatus").mockImplementation(() => new Promise(() => {}));
    const onStartSharing = vi.fn();

    render(<HookHarness mode="video_call" onStartSharing={onStartSharing} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    expect(screen.queryByRole("button", { name: "直接开始视频" })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    fireEvent.click(screen.getByRole("button", { name: "直接开始视频" }));
    expect(onStartSharing.mock.calls).toEqual([["video_call"]]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("still starts the stopped local service when sharing goes ahead after the check timed out", async () => {
    vi.useFakeTimers();
    const stopped = makeStatus({ health: makeHealth({ modelPresent: false, models: [], ok: false }) });
    let resolveCheck!: (value: PerceptionStatusResponse) => void;
    vi.spyOn(perceptionRepo, "getPerceptionStatus")
      .mockImplementationOnce(() => new Promise((resolve) => (resolveCheck = resolve)))
      .mockResolvedValue(stopped);
    const startSpy = vi
      .spyOn(perceptionRepo, "startPerceptionLocalServer")
      .mockResolvedValue({ localServer: makeServer({ starting: true, state: "starting" }), ok: true });
    const onStartSharing = vi.fn();

    render(<HookHarness onStartSharing={onStartSharing} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(startSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "仅共享屏幕" }));
    expect(onStartSharing).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(startSpy).toHaveBeenCalledTimes(1);

    resolveCheck(stopped); // the abandoned check must not start it a second time
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["already running", { health: makeHealth() }],
    ["already starting", { localServer: makeServer({ starting: true, state: "starting" }) }],
    ["model not downloaded", { setup: { status: "not_started" } }],
    ["unsupported here", { localServerSupported: false }],
  ] as const)("does not start the local service when it is %s", (_name, overrides) => {
    expect(canStartStoppedLocalServer(makeStatus(overrides))).toBe(false);
    expect(canStartStoppedLocalServer(makeStatus())).toBe(true);
  });

  it("rejects stale managed local server and failed post-start health probes", async () => {
    const startSpy = vi.spyOn(perceptionRepo, "startPerceptionLocalServer").mockResolvedValue({
      localServer: makeServer({ managed: true, running: true, state: "running" }),
      ok: true,
    });
    const statusSpy = vi
      .spyOn(perceptionRepo, "getPerceptionStatus")
      .mockResolvedValueOnce(
        makeStatus({
          health: makeHealth({ error: "connection refused", models: [], ok: false }),
          localServer: makeServer({ managed: true, running: true, state: "running" }),
        }),
      )
      .mockResolvedValueOnce(makeStatus({ health: makeHealth({ error: "down", models: [], ok: false }) }))
      .mockResolvedValueOnce(
        makeStatus({
          health: makeHealth({ error: "model crashed", models: [], ok: false }),
          localServer: makeServer({ managed: true, running: true, state: "running" }),
        }),
      )
      .mockResolvedValueOnce(makeStatus({ health: makeHealth({ error: "down", models: [], ok: false }) }))
      .mockResolvedValueOnce(
        makeStatus({
          health: makeHealth({ modelPresent: false, models: ["other-model"], ok: true }),
          localServer: makeServer({ managed: true, running: true, state: "running" }),
        }),
      );

    render(<HookHarness onStartSharing={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));
    expect(await screen.findByText("连接失败：connection refused")).toBeVisible();
    expect(startSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    expect(await screen.findByText("连接失败：model crashed")).toBeVisible();
    expect(startSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    expect(await screen.findByText("未找到配置的模型（可用：other-model）")).toBeVisible();
    expect(statusSpy).toHaveBeenCalledTimes(5);
  });

  it("integrates with ChatStagePage and keeps local server running when stopping screen share", async () => {
    const track = { onended: null, readyState: "live", muted: false, stop: vi.fn() };
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValue({ getAudioTracks: () => [], getTracks: () => [track], getVideoTracks: () => [track] });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });
    const statusSpy = vi
      .spyOn(perceptionRepo, "getPerceptionStatus")
      .mockResolvedValueOnce(makeStatus())
      .mockResolvedValueOnce(
        makeStatus({
          health: makeHealth(),
          localServer: makeServer({ managed: true, running: true, state: "running" }),
        }),
      );
    const startSpy = vi.spyOn(perceptionRepo, "startPerceptionLocalServer").mockResolvedValue({
      localServer: makeServer({ managed: true, running: true, state: "running" }),
      ok: true,
    });
    const stopSpy = vi.spyOn(perceptionRepo, "stopPerceptionLocalServer");

    render(
      <ToastProvider>
        <MemoryRouter>
          <I18nProvider language="zh_CN">
            <ChatStagePage />
          </I18nProvider>
        </MemoryRouter>
      </ToastProvider>,
    );

    // The sample state has choices up, so the dialog toolbar is folded into its menu button.
    fireEvent.click(await screen.findByRole("button", { name: "更多操作" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "共享屏幕" }));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(statusSpy).toHaveBeenLastCalledWith({ probe: true }));
    fireEvent.click(await screen.findByRole("button", { name: "选择共享窗口" }));
    await waitFor(() => expect(getDisplayMedia).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "停止屏幕共享" }));
    expect(track.stop).toHaveBeenCalled();
    expect(stopSpy).not.toHaveBeenCalled();
  });

  it("delegates directly when getDisplayMedia is unsupported without calling backend", () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    const statusSpy = vi.spyOn(perceptionRepo, "getPerceptionStatus");
    const onStartSharing = vi.fn();

    render(<HookHarness onStartSharing={onStartSharing} />);
    fireEvent.click(screen.getByRole("button", { name: "触发共享屏幕" }));

    expect(onStartSharing).toHaveBeenCalledTimes(1);
    expect(statusSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
