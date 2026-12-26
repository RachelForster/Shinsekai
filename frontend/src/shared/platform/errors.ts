import type { MessageKey, TranslateFn } from "../i18n";
import { frontendMessages } from "../i18n/messages";
import { getActiveFrontendLanguage, translateRuntimeMessage } from "../i18n/runtimeLanguage";

export class PlatformRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errorCode?: string,
    readonly errorParams?: Record<string, string | number>,
  ) {
    super(message);
    this.name = "PlatformRequestError";
  }
}

export function platformErrorCode(error: unknown): string | undefined {
  return error instanceof PlatformRequestError ? error.errorCode : undefined;
}

export function resolvePlatformErrorMessage(
  errorCode: string | undefined,
  errorParams: Record<string, string | number> | undefined,
  fallback: string,
  t?: TranslateFn,
): string {
  const code = errorCode?.trim();
  if (code) {
    const key = `error.${code}` as MessageKey;
    const activeLang = getActiveFrontendLanguage();
    const hasKey =
      Object.prototype.hasOwnProperty.call(frontendMessages[activeLang], key) ||
      Object.prototype.hasOwnProperty.call(frontendMessages.zh_CN, key);
    if (hasKey) {
      return t ? t(key, errorParams) : translateRuntimeMessage(key, errorParams);
    }
  }
  return fallback;
}

export function formatPlatformError(error: unknown, t?: TranslateFn): string {
  if (error instanceof PlatformRequestError) {
    return resolvePlatformErrorMessage(error.errorCode, error.errorParams, error.message, t);
  }
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : String(error);
}
