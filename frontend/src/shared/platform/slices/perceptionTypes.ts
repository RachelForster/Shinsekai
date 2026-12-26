export interface PerceptionRawBufferStats {
  stateKeys: number;
  pendingEvents: number;
  hasFrame: boolean;
  dirty: boolean;
  game: string;
}

export interface PerceptionRpCacheStatus {
  currentDigest: string;
  currentScene?: string;
  currentMood?: string;
  effectiveSalienceThreshold?: number;
  effectiveProactiveCooldownSec?: number;
  effectiveReflexCooldownSec?: number;
  recentDigestCount: number;
  unconsumedEventCount: number;
  totalNotableEvents: number;
  lastSalience: number;
  playerBusy: boolean;
  videoCallActive?: boolean;
  game: string;
  updatedAt: number;
}

export interface ScreenOcrRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `auto` reads the whole page when the screen shows one, otherwise only the subtitles. */
export type ScreenOcrScope = { mode: "auto" | "bottom" | "full" } | { mode: "region"; region: ScreenOcrRegion };

export type ScreenPlaybackAudioState = "unavailable" | "playing" | "quiet" | "stopped";

export interface ScreenPlaybackAudioSettings {
  quietWindowMs: number;
  pauseSilenceMs: number;
  pauseStillMs: number;
  minPlaybackMs: number;
  silenceRms: number;
  quietRatio: number;
}

/** Whether screen frames were sent, masked or held back because of excluded windows. */
export interface PerceptionFramePrivacy {
  blocked: boolean;
  reason: string;
  maskedRegions: number;
}

export interface PerceptionRuntimeState {
  enabled: boolean;
  active: boolean;
  screenShareActive: boolean;
  capturePaused?: boolean;
  videoCallActive?: boolean;
  model: string;
  baseUrl: string;
  intervalSec: number;
  captureIntervalSec?: number;
  ocrIntervalSec?: number;
  frameMaxSide: number;
  diffThreshold: number;
  ocrEnabled?: boolean;
  screenPlaybackAudioSettings?: ScreenPlaybackAudioSettings;
  reflexEnabled: boolean;
  proactiveEnabled: boolean;
  salienceThreshold: number;
  lastError: string;
  /** Frames are shared, but the vision service cannot be reached: nobody is watching. */
  serviceUnreachable?: boolean;
  framePrivacy?: PerceptionFramePrivacy;
  rawBuffer?: PerceptionRawBufferStats;
  rpCache?: PerceptionRpCacheStatus;
}

export interface PerceptionEndpointOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  pythonPath?: string;
}

export interface PerceptionSetupStatus {
  status: "ready" | "not_started" | "error" | "missing_dependency" | "remote_only";
  localServerSupported?: boolean;
  downloadable?: boolean;
  message?: string;
  modelCached?: boolean;
  moduleName?: string;
  packageName?: string;
  pythonPath?: string;
}

export interface PerceptionHealthProbe {
  ok: boolean;
  baseUrl: string;
  configuredModel: string;
  modelPresent?: boolean;
  models: string[];
  error?: string;
  imageTest?: { ok: boolean; error?: string };
}

export interface PerceptionLocalServerStatus {
  state: "stopped" | "starting" | "running" | "external_running" | "failed" | "unsupported";
  localServerSupported?: boolean;
  running: boolean;
  starting: boolean;
  managed: boolean;
  pid: number | null;
  pythonPath: string;
  detectedPythonPath: string;
  baseUrl: string;
  model: string;
  error: string;
  logs: string[];
}

export interface PerceptionLocalServerStartInput {
  baseUrl?: string;
  model?: string;
  pythonPath?: string;
  device?: string;
}

export interface PerceptionStatusResponse {
  chatSessionActive: boolean;
  config: {
    enabled: boolean;
    baseUrl: string;
    model: string;
    intervalSec: number;
    captureIntervalSec?: number;
    ocrIntervalSec?: number;
    frameMaxSide: number;
    diffThreshold: number;
    reflexEnabled: boolean;
    reflexCooldownSec: number;
    proactiveEnabled: boolean;
    salienceThreshold: number;
    proactiveCooldownSec: number;
  };
  ingestUrl: string;
  localServer?: PerceptionLocalServerStatus;
  localServerSupported?: boolean;
  runtime: PerceptionRuntimeState | null;
  setup?: PerceptionSetupStatus;
  health?: PerceptionHealthProbe;
}

/** What the user picked in the share dialog; `unknown` when the browser does not say. */
export type ScreenShareSurface = "monitor" | "window" | "browser" | "unknown";

export interface PerceptionIngestInput {
  /** Screen share only: true drops what the backend queued and stops all reading until false. */
  capturePaused?: boolean;
  capturedAtMs?: number;
  forUserQuery?: boolean;
  frameDiff?: number;
  source?: string;
  game?: string;
  state?: Record<string, unknown>;
  replaceState?: boolean;
  event?: string | { type: string; data?: Record<string, unknown> };
  data?: Record<string, unknown>;
  events?: Array<{ type: string; data?: Record<string, unknown> }>;
  imageBase64?: string;
  mimeType?: string;
  ocrOnly?: boolean;
  ocrScope?: ScreenOcrScope;
  width?: number;
  height?: number;
  screenPlaybackAudio?: ScreenPlaybackAudioState;
  screenShareActive?: boolean;
  shareSurface?: ScreenShareSurface;
  /** Native id of the shared window when the browser exposes it (Chromium track label). */
  shareWindowHandle?: number;
  videoCallActive?: boolean;
}

export interface PerceptionIngestResult {
  ok: boolean;
  accepted: boolean;
  reason?: string;
  perception?: PerceptionRuntimeState | null;
}

export interface PerceptionPlatform {
  clear: () => Promise<{ ok: boolean; accepted: boolean; perception?: PerceptionRuntimeState | null }>;
  ingest: (input: PerceptionIngestInput) => Promise<PerceptionIngestResult>;
  startServer: (
    input?: PerceptionLocalServerStartInput,
  ) => Promise<{ ok: boolean; localServer: PerceptionLocalServerStatus }>;
  status: (options?: PerceptionEndpointOptions & { probe?: boolean }) => Promise<PerceptionStatusResponse>;
  stopServer: () => Promise<{ ok: boolean; localServer: PerceptionLocalServerStatus }>;
  testImage: (options: PerceptionEndpointOptions) => Promise<PerceptionHealthProbe>;
}
