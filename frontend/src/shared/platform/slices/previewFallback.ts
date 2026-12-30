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

export interface PreviewFallbackOptions<T extends object> {
  optionalKeys?: ReadonlyArray<OptionalKeys<T> | PropertyKey>;
}

type OptionalKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

type AsyncRequiredKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : T[K] extends (...args: never) => Promise<unknown> ? K : never;
}[keyof T];

export type PartialPreviewSlice<T> = Partial<Pick<T, AsyncRequiredKeys<T>>> & Omit<T, AsyncRequiredKeys<T>>;

export type PartialPreviewPlatform = {
  [K in keyof ShinsekaiPlatform]: PartialPreviewSlice<ShinsekaiPlatform[K]>;
};

type OptionalCapabilitiesRegistry = {
  readonly [S in keyof ShinsekaiPlatform as OptionalKeys<ShinsekaiPlatform[S]> extends never ? never : S]: {
    readonly [K in OptionalKeys<ShinsekaiPlatform[S]>]: true;
  };
};

// Keep in sync with optional (`?:`) members on ShinsekaiPlatform slices so capability checks stay `undefined`.
const OPTIONAL_PLATFORM_CAPABILITIES: OptionalCapabilitiesRegistry = {
  agent: { describeImage: true, executorSettings: true },
  characters: {
    annotateModelPreview: true,
    cancelModelPreviewAnnotation: true,
    cancelVoiceReferenceTask: true,
    voiceDesign: true,
    listDeletionLocks: true,
  },
  chat: {
    sendAudioChunk: true,
  },
  files: {
    captureScreen: true,
    openAssetFolder: true,
    stageUploads: true,
    thumbnailBatch: true,
  },
};

const OPTIONAL_CAPABILITY_KEYS_BY_SLICE = new Map<string, ReadonlySet<PropertyKey>>(
  Object.entries(OPTIONAL_PLATFORM_CAPABILITIES).map(([sliceName, keys]) => [
    sliceName,
    new Set<PropertyKey>(Object.keys(keys)),
  ]),
);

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

export function withPreviewFallback<T extends object>(
  sliceName: string,
  implementation: PartialPreviewSlice<T> & ThisType<T>,
  options?: PreviewFallbackOptions<T>,
): T {
  if (Reflect.get(implementation, PREVIEW_FALLBACK_MARKER) === true) {
    return implementation as T;
  }

  const builtInOptionalKeys = OPTIONAL_CAPABILITY_KEYS_BY_SLICE.get(sliceName);
  const extraOptionalKeys = options?.optionalKeys?.length ? new Set<PropertyKey>(options.optionalKeys) : null;
  const fallbackMethods = new Map<PropertyKey, (...args: unknown[]) => Promise<never>>();

  return new Proxy(implementation as Record<PropertyKey, unknown>, {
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
      if (builtInOptionalKeys?.has(prop) || extraOptionalKeys?.has(prop)) {
        return undefined;
      }
      let fallback = fallbackMethods.get(prop);
      if (!fallback) {
        const methodName = String(prop);
        fallback = (..._args: unknown[]) => Promise.reject(createPreviewUnsupportedError(sliceName, methodName));
        fallbackMethods.set(prop, fallback);
      }
      return fallback;
    },
  }) as unknown as T;
}

export function wrapPlatformWithPreviewFallback(platform: PartialPreviewPlatform): ShinsekaiPlatform {
  const wrapped = {} as Record<string, unknown>;
  for (const [sliceName, slice] of Object.entries(platform)) {
    wrapped[sliceName] = withPreviewFallback<Record<string, unknown>>(
      sliceName,
      slice as unknown as PartialPreviewSlice<Record<string, unknown>>,
    );
  }
  return wrapped as unknown as ShinsekaiPlatform;
}
