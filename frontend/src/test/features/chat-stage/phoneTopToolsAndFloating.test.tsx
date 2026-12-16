/// <reference types="vitest/jsdom" />

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatConfigFloatingSection } from "../../../features/chat-stage/components/chat-config/ChatConfigFloatingSection";
import { TopStageTools } from "../../../features/chat-stage/components/TopStageTools";
import type { ShinsekaiAndroidNativeBridge } from "../../../shared/desktop/androidNativeBridge";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

function renderTools(phoneLayout: boolean) {
  return render(
    <I18nProvider language="en">
      <TopStageTools
        hidden={false}
        onCloseDesktopWindow={async () => {}}
        onOpenPluginPage={() => {}}
        onOpenWorkspace={() => {}}
        onThemePickerOpenChange={() => {}}
        onTokenUsageOpenChange={() => {}}
        phoneLayout={phoneLayout}
        standaloneDesktopWindow={false}
        status="idle"
        themePickerOpen={false}
        tokenUsageAvailable={false}
        tokenUsageOpen={false}
        transportMode="websocket"
        transportState="connected"
      />
    </I18nProvider>,
  );
}

function installBridge(overrides: Partial<ShinsekaiAndroidNativeBridge> = {}) {
  let auto = false;
  const bridge: ShinsekaiAndroidNativeBridge = {
    isAvailable: () => true,
    isP2pKeepaliveRunning: () => false,
    setP2pKeepalive: vi.fn(),
    showFloatingNow: () => true,
    updateFloatingState: vi.fn(),
    isFloatingAutoOnLeave: () => auto,
    setFloatingAutoOnLeave: vi.fn((enabled: boolean) => {
      auto = enabled;
      return true;
    }),
    setChatStageActive: vi.fn(),
    ...overrides,
  };
  window.ShinsekaiAndroid = bridge;
  return bridge;
}

afterEach(() => {
  cleanup();
  delete window.ShinsekaiAndroid;
});

describe("phone top tools", () => {
  it("keeps the tools folded behind one button on a phone", () => {
    const { container } = renderTools(true);
    const controls = container.querySelector(".top-stage-tools__controls") as HTMLElement;
    const toggle = screen.getByRole("button", { name: "Chat tools" });

    expect(controls.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    expect(controls.hidden).toBe(false);
    expect(container.querySelector(".top-stage-tools")?.getAttribute("data-controls-open")).toBe("true");

    fireEvent.click(toggle);
    expect(controls.hidden).toBe(true);
  });

  it("closes the folded tools on a tap outside", () => {
    const { container } = renderTools(true);
    fireEvent.click(screen.getByRole("button", { name: "Chat tools" }));
    fireEvent.pointerDown(document.body);
    expect((container.querySelector(".top-stage-tools__controls") as HTMLElement).hidden).toBe(true);
  });

  it("shows the tools directly outside the phone layout", () => {
    const { container } = renderTools(false);
    expect(screen.queryByRole("button", { name: "Chat tools" })).toBeNull();
    expect((container.querySelector(".top-stage-tools__controls") as HTMLElement).hidden).toBe(false);
  });
});

describe("floating window setting", () => {
  const renderSection = () =>
    render(
      <I18nProvider language="en">
        <ChatConfigFloatingSection />
      </I18nProvider>,
    );

  it("is hidden when the APK has no auto floating support", () => {
    installBridge({ setFloatingAutoOnLeave: undefined });
    renderSection();
    expect(screen.queryByText("Show the floating window when leaving the app")).toBeNull();
  });

  it("saves the choice through the Android bridge", () => {
    const bridge = installBridge();
    renderSection();
    const toggle = screen.getByLabelText("Show the floating window when leaving the app") as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(bridge.setFloatingAutoOnLeave).toHaveBeenCalledWith(true);
    expect(toggle.checked).toBe(true);
  });

  it("stays off while the overlay permission is still missing", () => {
    installBridge({ isFloatingAutoOnLeave: () => false, setFloatingAutoOnLeave: vi.fn(() => false) });
    renderSection();
    const toggle = screen.getByLabelText("Show the floating window when leaving the app") as HTMLInputElement;
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
  });
});
