import { afterEach, describe, expect, it } from "vitest";

import { setActiveFrontendLanguage } from "../../../shared/i18n/runtimeLanguage";
import { frontendMessages } from "../../../shared/i18n/messages";
import { formatPlatformError, PlatformRequestError } from "../../../shared/platform/errors";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import {
  withPreviewFallback,
  wrapPlatformWithPreviewFallback,
  type PartialPreviewPlatform,
} from "../../../shared/platform/slices/previewFallback";

describe("preview fallback proxy", () => {
  afterEach(() => {
    setActiveFrontendLanguage("zh_CN");
  });

  it("rejects unimplemented slice methods with structured preview_unsupported error", async () => {
    interface SampleSlice {
      existing: (value: string) => Promise<string>;
      futureAction: (payload: { id: string }) => Promise<void>;
    }

    const slice = withPreviewFallback<SampleSlice>("agent", {
      existing: async (value) => `ok:${value}`,
    });

    await expect(slice.existing("test")).resolves.toBe("ok:test");

    let caught: unknown;
    try {
      await slice.futureAction({ id: "1" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PlatformRequestError);
    const requestError = caught as PlatformRequestError;
    expect(requestError.status).toBe(501);
    expect(requestError.errorCode).toBe("preview_unsupported");
    expect(requestError.errorParams).toEqual({ operation: "agent.futureAction" });

    for (const lang of ["zh_CN", "en", "ja"] as const) {
      setActiveFrontendLanguage(lang);
      const expected = frontendMessages[lang]["error.preview_unsupported"].replace("{operation}", "agent.futureAction");
      expect(formatPlatformError(requestError)).toBe(expected);
    }
  });

  it("avoids thenable traps and preserves standard object introspection", async () => {
    const slice = withPreviewFallback<{ ping: () => Promise<string> }>("chat", {
      ping: async () => "pong",
    });

    expect((slice as unknown as { then?: unknown }).then).toBeUndefined();
    const resolved = await Promise.resolve(slice);
    expect(resolved).toBe(slice);
    expect(JSON.stringify(slice)).toBe("{}");
    expect(String(slice)).toBe("[object Object]");
    expect(slice[Symbol.toStringTag as unknown as keyof typeof slice]).toBeUndefined();
    await expect(slice.ping()).resolves.toBe("pong");
  });

  it("caches generated fallback functions per missing property and avoids double-wrapping", async () => {
    interface DemoSlice {
      alpha: () => Promise<void>;
    }

    const wrappedOnce = withPreviewFallback<DemoSlice>("demo", {});
    const wrappedTwice = withPreviewFallback<DemoSlice>("demo", wrappedOnce);

    expect(wrappedTwice).toBe(wrappedOnce);
    expect(wrappedOnce.alpha).toBe(wrappedOnce.alpha);
    await expect(wrappedOnce.alpha()).rejects.toMatchObject({
      errorCode: "preview_unsupported",
      errorParams: { operation: "demo.alpha" },
      status: 501,
    });
  });

  it("protects spread slices in wrapPlatformWithPreviewFallback", async () => {
    const basePlatform = createBrowserPreviewPlatform();
    const spreadFiles = {
      ...basePlatform.files,
      fileUrl: (path: string) => `custom:${path}`,
    };

    const platform = wrapPlatformWithPreviewFallback({
      ...basePlatform,
      files: spreadFiles,
    } as PartialPreviewPlatform);

    expect(platform.files.fileUrl("a.png")).toBe("custom:a.png");
    expect(platform.agent).toBe(basePlatform.agent);

    const missingMethod = (platform.files as unknown as Record<string, () => Promise<unknown>>).unimplementedFileOp;
    await expect(missingMethod()).rejects.toMatchObject({
      errorCode: "preview_unsupported",
      errorParams: { operation: "files.unimplementedFileOp" },
      status: 501,
    });
  });
});
