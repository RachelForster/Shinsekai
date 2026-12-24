import type { MessageValues, TranslateFn } from "./I18nProvider";
import { frontendMessages, isMessageKey, type MessageKey } from "./messages";
import { getActiveFrontendLanguage, translateRuntimeMessage } from "./runtimeLanguage";

export interface StructuredMessagePayload {
  errorCode?: string;
  errorParams?: Record<string, unknown>;
  fallback?: string;
  messageKey?: string;
  messageParams?: Record<string, unknown>;
}

export function sanitizeMessageValues(params?: Record<string, unknown> | null): MessageValues | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return undefined;
  }
  const safe: MessageValues = {};
  for (const [key, value] of Object.entries(params)) {
    const cleanKey = key.trim();
    if (!cleanKey) {
      continue;
    }
    if (typeof value === "string") {
      safe[cleanKey] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safe[cleanKey] = value;
    } else if (typeof value === "boolean") {
      safe[cleanKey] = String(value);
    }
  }
  return Object.keys(safe).length > 0 ? safe : undefined;
}

export function resolveStructuredMessage(payload: StructuredMessagePayload, t?: TranslateFn): string | undefined {
  const translate: TranslateFn = t ?? ((key, values) => translateRuntimeMessage(key, values));
  const rawErrorCode = payload.errorCode?.trim();
  const safeErrorParams = sanitizeMessageValues(payload.errorParams);
  const safeMessageParams = sanitizeMessageValues(payload.messageParams);

  let errorDetail: string | undefined;
  if (rawErrorCode) {
    const errorKey = `error.${rawErrorCode}`;
    if (isMessageKey(errorKey)) {
      errorDetail = translate(errorKey, safeErrorParams);
    }
  }

  const rawMessageKey = payload.messageKey?.trim();
  if (rawMessageKey && isMessageKey(rawMessageKey)) {
    const mergedParams: MessageValues | undefined =
      errorDetail !== undefined ? { detail: errorDetail, ...(safeMessageParams ?? {}) } : safeMessageParams;
    const rawTemplate =
      frontendMessages[getActiveFrontendLanguage()][rawMessageKey] ?? frontendMessages.zh_CN[rawMessageKey] ?? "";
    const hasDetail = Boolean(mergedParams && Object.prototype.hasOwnProperty.call(mergedParams, "detail"));
    if (rawTemplate.includes("{detail}") && !hasDetail) {
      return payload.fallback;
    }
    return translate(rawMessageKey as MessageKey, mergedParams);
  }

  if (errorDetail !== undefined) {
    return errorDetail;
  }

  return payload.fallback;
}
