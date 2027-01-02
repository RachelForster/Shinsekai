import {
  isDesktopBridgeRestarting,
  isTauriDesktop,
  waitForDesktopBridgeRestart,
  writeDesktopRestartDebugLog,
} from "../desktop/desktopApi";
import { translateRuntimeMessage } from "../i18n/runtimeLanguage";
import { PlatformRequestError } from "./errors";
import type { PackageExportOptions, TaskProgressOptions, TaskSnapshot } from "./slices/taskTypes";

export interface HttpTransport {
  apiBase: string;
  authToken: () => string;
  bridgeUrl: (path: string) => string;
  encodePath: (value: string) => string;
  exportPackage: (resource: string, name: string, options?: PackageExportOptions) => Promise<string>;
  isFileList: (items: File[] | string[]) => items is File[];
  openBridgeWindow: (path: string) => void;
  requestBlob: (path: string, init?: RequestInit) => Promise<Blob>;
  requestJson: <T>(path: string, init?: RequestInit) => Promise<T>;
  uploadFiles: <T>(path: string, files: File[]) => Promise<T>;
  waitForTask: <TResult>(
    initialTask: TaskSnapshot<TResult>,
    options?: TaskProgressOptions<TResult>,
  ) => Promise<TResult>;
}

const bridgeAuthTokens = new Map<string, string>();

function normalizedBaseUrl(baseUrl: string) {
  return baseUrl.replace(/\/$/, "");
}

function rememberBridgeAuthToken(baseUrl: string, authToken?: string) {
  const token = authToken?.trim() ?? "";
  const key = normalizedBaseUrl(baseUrl);
  if (token) {
    bridgeAuthTokens.set(key, token);
  } else {
    bridgeAuthTokens.delete(key);
  }
}

function bridgeAuthToken(baseUrl: string) {
  return bridgeAuthTokens.get(normalizedBaseUrl(baseUrl)) ?? "";
}

function bridgeAuthHeaders(baseUrl: string): Record<string, string> {
  const token = bridgeAuthToken(baseUrl);
  return token ? { "X-Shinsekai-Bridge-Token": token } : {};
}

function headersRecord(headers?: HeadersInit): Record<string, string> {
  if (!headers) {
    return {};
  }
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    const result: Record<string, string> = {};
    headers.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers.map(([key, value]) => [key, value]));
  }
  return { ...(headers as Record<string, string>) };
}

function appendBridgeAuthQuery(baseUrl: string, pathOrUrl: string) {
  const token = bridgeAuthToken(baseUrl);
  if (!token) {
    return pathOrUrl;
  }
  const separator = pathOrUrl.includes("?") ? "&" : "?";
  return `${pathOrUrl}${separator}shinsekai_bridge_token=${encodeURIComponent(token)}`;
}

function bridgeUrl(baseUrl: string, path: string) {
  const base = new URL(baseUrl);
  const url = new URL(appendBridgeAuthQuery(baseUrl, path), base);
  if (url.origin !== base.origin) {
    throw new Error("Bridge URL must stay on the active bridge origin");
  }
  return url.toString();
}

function openBridgeWindow(apiBase: string, path: string) {
  const url = bridgeUrl(apiBase, path);
  window.open(url, "_blank", "noopener,noreferrer");
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isDesktopRestarting() {
  return typeof window !== "undefined" && window.__SHINSEKAI_RESTARTING__ === true;
}

function errorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function waitForRestartExit(): Promise<never> {
  return new Promise(() => {});
}

function sanitizeRestartLogUrl(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function logSuppressedRestartError(method: string, url: string, error: unknown) {
  void writeDesktopRestartDebugLog(
    `httpPlatform suppressed restart disconnect method=${method} url=${sanitizeRestartLogUrl(url)} error=${errorMessage(
      error,
    )}`,
  );
}

function logThrownBridgeError(method: string, url: string, error: unknown) {
  void writeDesktopRestartDebugLog(
    `httpPlatform throwing bridge error method=${method} url=${sanitizeRestartLogUrl(url)} restarting=${isDesktopRestarting()} error=${errorMessage(
      error,
    )}`,
  );
}

function logBridgeRestartRetry(method: string, url: string, error: unknown) {
  void writeDesktopRestartDebugLog(
    `httpPlatform waiting for bridge restart method=${method} url=${sanitizeRestartLogUrl(url)} error=${errorMessage(
      error,
    )}`,
  );
}

function isTransientBridgeError(error: unknown) {
  const message = errorMessage(error);
  return /127\.0\.0\.1|localhost|connection refused|could not connect|failed to fetch|network/i.test(message);
}

async function fetchWithStartupRetry(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const retryable = method === "GET" || method === "HEAD";
  const maxRetryAttempts = retryable ? 15 : 1;
  let lastError: unknown;
  let attempt = 0;
  let waitedForBridgeRestart = false;
  for (;;) {
    try {
      return await fetch(url, init);
    } catch (error) {
      lastError = error;
      if (isDesktopBridgeRestarting() && isTransientBridgeError(error) && !waitedForBridgeRestart) {
        waitedForBridgeRestart = true;
        logBridgeRestartRetry(method, url, error);
        await waitForDesktopBridgeRestart();
        continue;
      }
      if (isDesktopRestarting() && isTransientBridgeError(error)) {
        logSuppressedRestartError(method, url, error);
        return waitForRestartExit();
      }
      if (!retryable || !isTransientBridgeError(error)) {
        if (isTransientBridgeError(error)) {
          logThrownBridgeError(method, url, error);
        }
        throw error;
      }
      if (attempt + 1 >= maxRetryAttempts) {
        break;
      }
      attempt += 1;
      await delay(200 + attempt * 150);
    }
  }
  if (isTransientBridgeError(lastError)) {
    logThrownBridgeError(method, url, lastError);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function parseErrorParams(raw: unknown): Record<string, string | number> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" || typeof value === "number") {
      result[key] = value;
    } else if (value !== null && value !== undefined) {
      result[key] = String(value);
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

async function toPlatformResponseError(response: Response): Promise<PlatformRequestError> {
  const data = await response.json().catch(() => ({}));
  const message = typeof data?.error === "string" ? data.error : `${response.status} ${response.statusText}`;
  const errorCode = typeof data?.errorCode === "string" ? data.errorCode : undefined;
  const errorParams = parseErrorParams(data?.errorParams);
  return new PlatformRequestError(message, response.status, errorCode, errorParams);
}

async function requestJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...bridgeAuthHeaders(baseUrl),
    ...headersRecord(init?.headers),
  };
  const requestInit: RequestInit = {
    ...init,
    headers: requestHeaders,
  };
  const response = await fetchWithStartupRetry(`${baseUrl}${path}`, requestInit);
  if (!response.ok) {
    throw await toPlatformResponseError(response);
  }
  const data = await response.json().catch(() => ({}));
  return data as T;
}

async function requestBlob(baseUrl: string, path: string, init?: RequestInit): Promise<Blob> {
  const requestHeaders: Record<string, string> = {
    ...(init?.body ? { "Content-Type": "application/json" } : {}),
    ...bridgeAuthHeaders(baseUrl),
    ...headersRecord(init?.headers),
  };
  const response = await fetchWithStartupRetry(`${baseUrl}${path}`, {
    ...init,
    headers: requestHeaders,
  });
  if (!response.ok) {
    throw await toPlatformResponseError(response);
  }
  return response.blob();
}

async function requestForm<T>(baseUrl: string, path: string, formData: FormData): Promise<T> {
  const url = `${baseUrl}${path}`;
  const headers = bridgeAuthHeaders(baseUrl);
  const init: RequestInit = {
    body: formData,
    method: "POST",
  };
  if (Object.keys(headers).length) {
    init.headers = headers;
  }
  const response = await fetch(url, init).catch(async (error) => {
    if (isDesktopBridgeRestarting() && isTransientBridgeError(error)) {
      logBridgeRestartRetry("POST", url, error);
      await waitForDesktopBridgeRestart();
      return fetch(url, init);
    }
    if (isDesktopRestarting() && isTransientBridgeError(error)) {
      logSuppressedRestartError("POST", url, error);
      return waitForRestartExit();
    }
    throw error;
  });
  if (!response.ok) {
    throw await toPlatformResponseError(response);
  }
  const data = await response.json().catch(() => ({}));
  return data as T;
}

function encodePath(value: string) {
  return encodeURIComponent(value);
}

function isFileList(items: File[] | string[]): items is File[] {
  return items.some((item) => item instanceof File);
}

function uploadFiles<T>(apiBase: string, path: string, files: File[]): Promise<T> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file, file.name);
  }
  return requestForm<T>(apiBase, path, formData);
}

function openDownload(apiBase: string, path: string) {
  openBridgeWindow(apiBase, `/api/download?path=${encodeURIComponent(path)}`);
}

async function exportPackage(apiBase: string, resource: string, name: string, options?: PackageExportOptions) {
  const openFolder = isTauriDesktop() && (options?.openFolder ?? true);
  const result = await requestJson<{ downloadUrl: string; path: string; folderOpened?: boolean }>(
    apiBase,
    `/api/${resource}/export`,
    {
      body: JSON.stringify({ name, ...(openFolder ? { openFolder: true } : {}) }),
      method: "POST",
    },
  );
  // One of several files stays in the output folder: a browser lets only the first download window through.
  if (!options && result.folderOpened !== true) {
    openDownload(apiBase, result.path);
  }
  return result.path;
}

function isTaskRunning(task: TaskSnapshot) {
  return task.status === "queued" || task.status === "running";
}

async function waitForTask<TResult>(
  apiBase: string,
  initialTask: TaskSnapshot<TResult>,
  options?: TaskProgressOptions<TResult>,
): Promise<TResult> {
  let task = initialTask;
  options?.onTaskUpdate?.(task);

  while (isTaskRunning(task)) {
    await delay(450);
    task = await requestJson<TaskSnapshot<TResult>>(apiBase, `/api/tasks/${encodePath(task.id)}`);
    options?.onTaskUpdate?.(task);
  }

  if (task.status === "failed") {
    const fallbackMessage = task.error || task.message || translateRuntimeMessage("plat.http.taskFailed");
    if (task.errorCode) {
      throw new PlatformRequestError(
        fallbackMessage,
        task.httpStatus ?? 500,
        task.errorCode,
        parseErrorParams(task.errorParams),
      );
    }
    throw new Error(fallbackMessage);
  }
  if (task.status === "cancelled") {
    const error = new Error(task.message || translateRuntimeMessage("plat.http.taskCancelled"));
    error.name = "TaskCancelledError";
    throw error;
  }
  if (!task.result) {
    throw new Error(task.message || translateRuntimeMessage("plat.http.taskEmptyResult"));
  }
  return task.result;
}

export function createHttpTransport(baseUrl: string, authToken = ""): HttpTransport {
  const apiBase = normalizedBaseUrl(baseUrl);
  rememberBridgeAuthToken(apiBase, authToken);

  return {
    apiBase,
    authToken: () => bridgeAuthToken(apiBase),
    bridgeUrl: (path) => bridgeUrl(apiBase, path),
    encodePath,
    exportPackage: (resource, name, options) => exportPackage(apiBase, resource, name, options),
    isFileList,
    openBridgeWindow: (path) => openBridgeWindow(apiBase, path),
    requestBlob: (path, init) => requestBlob(apiBase, path, init),
    requestJson: (path, init) => requestJson(apiBase, path, init),
    uploadFiles: (path, files) => uploadFiles(apiBase, path, files),
    waitForTask: (initialTask, options) => waitForTask(apiBase, initialTask, options),
  };
}
