import { afterEach, describe, expect, it } from "vitest";

import { sendChatAudioChunk } from "../../../entities/chat/repository";
import { setActiveFrontendLanguage } from "../../../shared/i18n/runtimeLanguage";
import { frontendMessages } from "../../../shared/i18n/messages";
import { formatPlatformError, PlatformRequestError } from "../../../shared/platform/errors";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import { resetPlatformForModeSwitch } from "../../../shared/platform/platform";
import { createStandalonePlatform } from "../../../shared/platform/standalone";
import {
  withPreviewFallback,
  wrapPlatformWithPreviewFallback,
  type PartialPreviewPlatform,
} from "../../../shared/platform/slices/previewFallback";
import type { CharactersPlatform } from "../../../shared/platform/types";

describe("preview fallback proxy", () => {
  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
    resetPlatformForModeSwitch();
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

  it("leaves unimplemented optional capabilities undefined on browser preview and standalone", () => {
    const platforms = [createBrowserPreviewPlatform(), createStandalonePlatform({ target: "web" })];
    for (const platform of platforms) {
      expect(platform.chat.sendAudioChunk).toBeUndefined();
      expect("sendAudioChunk" in platform.chat).toBe(false);
      expect(platform.characters.annotateModelPreview).toBeUndefined();
      expect(platform.characters.cancelModelPreviewAnnotation).toBeUndefined();
      expect(platform.files.captureScreen).toBeUndefined();
      expect("captureScreen" in platform.files).toBe(false);

      expect(typeof platform.characters.cancelVoiceReferenceTask).toBe("function");
      expect(typeof platform.files.stageUploads).toBe("function");
      expect(typeof platform.files.thumbnailBatch).toBe("function");
    }
  });

  it("returns false synchronously from sendChatAudioChunk when browser preview omits sendAudioChunk", () => {
    const previewPlatform = createBrowserPreviewPlatform();
    window.__SHINSEKAI_IPC__ = previewPlatform;
    resetPlatformForModeSwitch();

    expect(sendChatAudioChunk(new ArrayBuffer(4))).toBe(false);
  });

  it("preserves omitted optional capabilities on wrapped slices while rejecting omitted required async methods", async () => {
    const characters = withPreviewFallback<CharactersPlatform>("characters", {});
    expect(characters.annotateModelPreview).toBeUndefined();
    expect(characters.cancelModelPreviewAnnotation).toBeUndefined();
    expect(characters.cancelVoiceReferenceTask).toBeUndefined();

    await expect(characters.list()).rejects.toMatchObject({
      errorCode: "preview_unsupported",
      errorParams: { operation: "characters.list" },
      status: 501,
    });
  });

  it("respects custom optionalKeys passed to withPreviewFallback", async () => {
    interface CustomSlice {
      requiredAsync: () => Promise<string>;
      optionalCap?: () => boolean;
    }

    const custom = withPreviewFallback<CustomSlice>("custom", {}, { optionalKeys: ["optionalCap"] });
    expect(custom.optionalCap).toBeUndefined();

    await expect(custom.requiredAsync()).rejects.toMatchObject({
      errorCode: "preview_unsupported",
      errorParams: { operation: "custom.requiredAsync" },
      status: 501,
    });
  });
});
