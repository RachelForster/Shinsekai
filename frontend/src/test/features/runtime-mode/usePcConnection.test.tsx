import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RemotePcConnectionTab } from "../../../features/runtime-mode/RemotePcConnectionTab";
import type { P2pMobileConnectionStatus } from "../../../shared/desktop/p2pApi";
import { I18nProvider } from "../../../shared/i18n";
import { p2pConnectionManager } from "../../../shared/platform/p2pConnectionManager";
import { saveRemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";
import { ToastProvider } from "../../../shared/ui";
import { connectedStatus } from "../../shared/platform/p2pManagerFakes";

/** The connection screen on the real connection manager; only the native side of the phone is made up. */
const native = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn(), pair: vi.fn(), testAddress: vi.fn() }));
const PAIRING_LINK = "shinsekai://pair?v=1&eid=pc-endpoint-001&code=000000&exp=1999999999";

vi.mock("../../../shared/desktop/p2pApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/p2pApi")>()),
  connectP2pMobile: native.connect,
  disconnectP2pMobile: native.disconnect,
  isTauriP2pAvailable: () => true,
  pairP2pMobile: native.pair,
  scanNativeQrCode: async () => PAIRING_LINK,
}));
vi.mock("../../../shared/platform/platform", () => ({ resetPlatformForModeSwitch: () => undefined }));
vi.mock("../../../shared/platform/standalone", () => ({ testRemotePcBridge: native.testAddress }));

const idleStatus: P2pMobileConnectionStatus = {
  ...connectedStatus,
  localBaseUrl: null,
  localToken: null,
  state: "idle",
};

function answerLater() {
  let fail: (message: string) => void = () => undefined;
  let succeed: (status: P2pMobileConnectionStatus) => void = () => undefined;
  const promise = new Promise<P2pMobileConnectionStatus>((resolve, reject) => {
    fail = reject;
    succeed = resolve;
  });
  return { fail, promise, succeed };
}

function OpenPage({ load }: { load: () => Promise<string> }) {
  return <p>{useQuery({ queryFn: load, queryKey: ["page"] }).data}</p>;
}

function renderTab(load: () => Promise<string> = async () => "page") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider language="en">
        <ToastProvider>
          <OpenPage load={load} />
          <RemotePcConnectionTab />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

function pairedBefore() {
  saveRemoteBridgeConfig({
    mode: "remote-pc",
    pcEndpointId: "pc-endpoint-001",
    pcName: "Studio PC",
    transportType: "iroh",
    userDisconnected: true,
  });
}

describe("usePcConnection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    native.disconnect.mockResolvedValue(idleStatus);
  });

  afterEach(async () => {
    await act(async () => void (await p2pConnectionManager.unbind()));
  });

  it("starts the next try right after one was called off, and keeps to it when the phone hangs up late", async () => {
    const [first, second, hangUp] = [answerLater(), answerLater(), answerLater()];
    native.connect.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    native.disconnect.mockReturnValueOnce(hangUp.promise);
    pairedBefore();
    renderTab();

    fireEvent.click(button("Connect"));
    await waitFor(() => expect(native.connect).toHaveBeenCalledTimes(1));
    fireEvent.click(button("Cancel"));
    expect(button("Connect")).toBeEnabled();
    fireEvent.click(button("Connect"));
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    expect(native.connect).toHaveBeenCalledTimes(1);

    await act(async () => first.fail("[PEER_OFFLINE] nobody there"));
    expect(native.connect).toHaveBeenCalledTimes(2);
    await act(async () => hangUp.succeed(idleStatus));
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    expect(button("Cancel")).toBeEnabled();
    // Everything else still waits for the try that is under way, not only for the first one.
    expect(button("Unpair")).toBeDisabled();

    await act(async () => second.succeed(connectedStatus));
    expect(button("Disconnect")).toBeEnabled();
    expect(button("Unpair")).toBeEnabled();
  });

  it("can hang up and unpair right after pairing although no page gets an answer", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("page")
      .mockReturnValue(new Promise(() => {}));
    native.pair.mockResolvedValue(connectedStatus);
    renderTab(load);
    await screen.findByText("page");

    fireEvent.click(button("Scan QR code"));

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(button("Disconnect")).toBeEnabled();
    expect(button("Unpair")).toBeEnabled();
  });

  it("says in the app's language that nobody answers at an address", async () => {
    native.testAddress.mockRejectedValue(new TypeError("Failed to fetch"));
    saveRemoteBridgeConfig({ mode: "remote-pc", transportType: "lan", url: "http://192.168.1.42:8787" });
    renderTab();

    const reason = "Check that the PC is on and that phone access is turned on there.";
    expect(await screen.findByText(reason)).toBeInTheDocument();
    fireEvent.click(button("Local network address In use"));
    fireEvent.click(button("Test connection"));
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByText("Failed to fetch")).not.toBeInTheDocument();
  });
});
