import { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import { PlatformRequestError } from "../errors";
import type { ShinsekaiPlatform } from "../types";

const PREVIEW_FALLBACK_MARKER = Symbol("shinsekai.previewFallback");

const PASSTHROUGH_KEYS = new Set<PropertyKey>([
  "then",
  "catch",
  "finally",
  "toJSON",
  "valueOf",
  "toString",
  "constructor",
  "$$typeof",
]);

export type PartialPreviewPlatform = {
  [K in keyof ShinsekaiPlatform]: Partial<ShinsekaiPlatform[K]>;
};

export function createPreviewUnsupportedError(sliceName: string, methodName: string): PlatformRequestError {
  const operation = `${sliceName}.${methodName}`;
  return new PlatformRequestError(
    translateRuntimeMessage("error.preview_unsupported", { operation }),
    501,
    "preview_unsupported",
    {
      operation,
    },
  );
}

export function withPreviewFallback<T extends object>(sliceName: string, implementation: Partial<T> & ThisType<T>): T {
  if (Reflect.get(implementation, PREVIEW_FALLBACK_MARKER) === true) {
    return implementation as T;
  }

  const fallbackMethods = new Map<PropertyKey, (...args: unknown[]) => Promise<never>>();

  return new Proxy(implementation, {
    get(target, prop, receiver) {
      if (prop === PREVIEW_FALLBACK_MARKER) {
        return true;
      }
      if (
        Reflect.has(target, prop) ||
        typeof prop === "symbol" ||
        PASSTHROUGH_KEYS.has(prop) ||
        prop in Object.prototype
      ) {
        return Reflect.get(target, prop, receiver);
      }
      let fallback = fallbackMethods.get(prop);
      if (!fallback) {
        const methodName = String(prop);
        fallback = (..._args: unknown[]) => Promise.reject(createPreviewUnsupportedError(sliceName, methodName));
        fallbackMethods.set(prop, fallback);
      }
      return fallback;
    },
  }) as T;
}

export function wrapPlatformWithPreviewFallback(platform: PartialPreviewPlatform): ShinsekaiPlatform {
  const wrapped = {} as Record<string, unknown>;
  for (const [sliceName, slice] of Object.entries(platform)) {
    wrapped[sliceName] = withPreviewFallback(sliceName, slice as Record<string, unknown>);
  }
  return wrapped as unknown as ShinsekaiPlatform;
}
