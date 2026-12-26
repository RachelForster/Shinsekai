import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { holdAndroidBackButton } from "../../../shared/desktop/androidBackButton";

const native = vi.hoisted(() => ({
  onBackButtonPress: vi.fn(),
  unregister: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: native.onBackButtonPress }));

/** Presses the phone's back button as the app would report it. */
function pressBack() {
  native.onBackButtonPress.mock.calls.at(-1)?.[0]({ canGoBack: true });
}

describe("holdAndroidBackButton", () => {
  const setPageClosesOnBack = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    native.onBackButtonPress.mockResolvedValue({ unregister: native.unregister });
    vi.stubGlobal("ShinsekaiAndroid", { isAvailable: () => true, setPageClosesOnBack });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("closes what was opened last, one press at a time, and then lets go of the button", async () => {
    const closeSheet = vi.fn();
    const closeDialog = vi.fn();
    const releaseSheet = holdAndroidBackButton(closeSheet);
    const releaseDialog = holdAndroidBackButton(closeDialog);
    await vi.waitFor(() => expect(native.onBackButtonPress).toHaveBeenCalledOnce());
    expect(setPageClosesOnBack).toHaveBeenLastCalledWith(true);

    pressBack();
    expect(closeDialog).toHaveBeenCalledOnce();
    expect(closeSheet).not.toHaveBeenCalled();

    releaseDialog();
    pressBack();
    expect(closeSheet).toHaveBeenCalledOnce();
    expect(native.unregister).not.toHaveBeenCalled();

    releaseSheet();
    expect(setPageClosesOnBack).toHaveBeenLastCalledWith(false);
    await vi.waitFor(() => expect(native.unregister).toHaveBeenCalledOnce());
  });

  it("goes back in the history when a press arrives after everything was closed", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const release = holdAndroidBackButton(vi.fn());
    await vi.waitFor(() => expect(native.onBackButtonPress).toHaveBeenCalledOnce());
    release();

    pressBack();

    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });

  it("leaves the button alone outside the Android app", async () => {
    vi.stubGlobal("ShinsekaiAndroid", undefined);

    const release = holdAndroidBackButton(vi.fn());
    await Promise.resolve();
    release();

    expect(native.onBackButtonPress).not.toHaveBeenCalled();
  });
});
