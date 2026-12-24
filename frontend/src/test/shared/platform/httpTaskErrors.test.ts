import { afterEach, describe, expect, it, vi } from "vitest";

import { setActiveFrontendLanguage, translateMessage } from "../../../shared/i18n";
import { formatPlatformError, PlatformRequestError } from "../../../shared/platform/errors";
import { createHttpTransport } from "../../../shared/platform/httpTransport";

function mockJsonResponse(body: unknown, ok = true) {
  return Promise.resolve({
    json: () => Promise.resolve(body),
    ok,
    status: ok ? 200 : 400,
    statusText: ok ? "OK" : "Bad Request",
  } as Response);
}

describe("httpTransport task errorCode propagation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setActiveFrontendLanguage("zh_CN");
  });

  it("throws PlatformRequestError with errorCode/errorParams from failed tasks and formats cleanly", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const transport = createHttpTransport("http://127.0.0.1:8787", "token");

    let caught: unknown;
    try {
      await transport.waitForTask({
        createdAt: 1,
        error: "Fallback error",
        errorCode: "t2i_rate_limited",
        errorParams: { provider: "SiliconFlow" },
        httpStatus: 429,
        id: "t2i-fail",
        kind: "character-sprite-render",
        logs: [],
        message: "Fallback message",
        phase: "failed",
        status: "failed",
        title: "Render",
        updatedAt: 2,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PlatformRequestError);
    const reqErr = caught as PlatformRequestError;
    expect(reqErr.status).toBe(429);
    expect(reqErr.errorCode).toBe("t2i_rate_limited");
    expect(reqErr.errorParams).toEqual({ provider: "SiliconFlow" });

    setActiveFrontendLanguage("en");
    expect(formatPlatformError(reqErr)).toBe(
      translateMessage("en", "error.t2i_rate_limited", { provider: "SiliconFlow" }),
    );
    expect(formatPlatformError(reqErr, (k, v) => translateMessage("ja", k, v))).toBe(
      translateMessage("ja", "error.t2i_rate_limited", { provider: "SiliconFlow" }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        mockJsonResponse({
          createdAt: 1,
          error: "plain failure",
          id: "plain-fail",
          kind: "demo",
          logs: [],
          message: "plain failure",
          phase: "failed",
          status: "failed",
          title: "Demo",
          updatedAt: 2,
        }),
      ),
    );
    await expect(
      transport.waitForTask({
        createdAt: 1,
        id: "plain-fail",
        kind: "demo",
        logs: [],
        message: "",
        phase: "running",
        status: "running",
        title: "Demo",
        updatedAt: 1,
      }),
    ).rejects.toThrow("plain failure");
  });

  it("localizes bridge errorCode responses directly onto PlatformRequestError.message", async () => {
    setActiveFrontendLanguage("ja");
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        mockJsonResponse(
          {
            error: "Theme not found: neon",
            errorCode: "theme_not_found",
            errorParams: { id: "neon" },
          },
          false,
        ),
      ),
    );
    const transport = createHttpTransport("http://127.0.0.1:8787", "token");
    let caught: unknown;
    try {
      await transport.requestJson("/api/chat-themes/neon");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PlatformRequestError);
    const reqErr = caught as PlatformRequestError;
    expect(reqErr.errorCode).toBe("theme_not_found");
    expect(reqErr.message).toBe(translateMessage("ja", "error.theme_not_found", { id: "neon" }));
    expect(formatPlatformError(reqErr, (k, v) => translateMessage("zh_CN", k, v))).toBe(
      translateMessage("zh_CN", "error.theme_not_found", { id: "neon" }),
    );
  });
});
