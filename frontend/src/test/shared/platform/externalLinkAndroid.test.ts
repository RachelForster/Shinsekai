import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { ExternalLinkUnsupportedError } from "../../../shared/platform/externalLink";
import type { HttpTransport } from "../../../shared/platform/httpTransport";
import { createFilesHttpPlatform } from "../../../shared/platform/slices/workspaceHttpPlatform";

vi.mock("../../../shared/desktop/desktopApi", () => ({
  isTauriDesktop: () => false,
  openDesktopExternalUrl: vi.fn(),
}));

const URL = "https://platform.openai.com/settings/organization/billing/overview";

function platform() {
  return createFilesHttpPlatform({} as HttpTransport);
}

describe("openExternal outside the desktop app", () => {
  let windowOpen: MockInstance<typeof window.open>;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    windowOpen = vi.spyOn(window, "open").mockReturnValue(null);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  });

  afterEach(() => {
    delete window.ShinsekaiAndroid;
    vi.restoreAllMocks();
  });

  it("asks a newer Android app to open the system browser instead of loading the site in the app", async () => {
    const openExternalUrl = vi.fn().mockReturnValue(true);
    window.ShinsekaiAndroid = { isAvailable: () => true, openExternalUrl } as never;

    await platform().openExternal(URL);

    expect(openExternalUrl).toHaveBeenCalledWith(URL);
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("never navigates an older Android app away: it copies the link and reports it", async () => {
    window.ShinsekaiAndroid = { isAvailable: () => true } as never;

    await expect(platform().openExternal(URL)).rejects.toBeInstanceOf(ExternalLinkUnsupportedError);

    expect(writeText).toHaveBeenCalledWith(URL);
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("opens a new tab in an ordinary browser", async () => {
    await platform().openExternal(URL);

    expect(windowOpen).toHaveBeenCalledWith(URL, "_blank", "noopener,noreferrer");
  });
});
