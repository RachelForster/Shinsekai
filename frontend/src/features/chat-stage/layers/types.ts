import type { ReactNode } from "react";

import type {
  PluginStageLayerChrome,
  PluginStageLayerOptions,
  PluginStageLayerRegion,
  PluginStageLayerSlot,
} from "../../../shared/platform/types";

export type StageLayerSlot =
  | "backdrop"
  | "cg"
  | "underlay"
  | "scene"
  | "midground"
  | "dialog"
  | "controls"
  | "hud"
  | "chrome"
  | "drawer"
  | "modal"
  | "floating";

export type PluginAllowedStageSlot = PluginStageLayerSlot;

export type BuiltinStageLayerId =
  | "background"
  | "cg"
  | "ambient-back"
  | "sprites"
  | "ambient-front"
  | "scrim"
  | "dialog-stack"
  | "dialog-toolbar"
  | "input"
  | "replay-bar"
  | "busy"
  | "notification"
  | "stats"
  | "token-usage"
  | "reaction-bubble"
  | "effect-image"
  | "task-cards"
  | "top-tools"
  | "cg-controls"
  | "desktop-resize"
  | "mini-avatar"
  | "novel-drawer"
  | "story-debug"
  | "config-dialog"
  | "history-dialog"
  | "screen-share-settings"
  | "screen-share-preflight"
  | "camera-capture"
  | "screenshot-capture"
  | "video-call";

export type StageLayerPointerMode = "none" | "hitbox" | "auto";
export type StageLayerRegion = PluginStageLayerRegion;
export type StageLayerChrome = PluginStageLayerChrome;
export type StageLayerPluginOptions = PluginStageLayerOptions;

export interface StageLayerModePolicy {
  cg?: boolean;
  miniAvatar?: boolean;
  replay?: boolean;
}

export interface StageLayerResolveContext {
  cgActive: boolean;
  failedLayerIds?: ReadonlySet<string>;
  hiddenLayerIds?: ReadonlySet<string>;
  miniAvatarActive: boolean;
  replayActive: boolean;
}

export interface StageLayerRenderContext {
  hidden: boolean;
  slot: StageLayerSlot;
  suppressed: boolean;
  zIndex: number;
}

export interface StageLayerDefinition {
  blocksStageShortcuts?: boolean;
  builtinId?: BuiltinStageLayerId;
  id: string;
  keepMountedWhenHidden?: boolean;
  modes?: StageLayerModePolicy;
  opaqueSurface?: boolean;
  order?: number;
  pointerMode: StageLayerPointerMode;
  region?: StageLayerRegion;
  render: (ctx: StageLayerRenderContext) => ReactNode;
  replaces?: BuiltinStageLayerId[];
  slot: StageLayerSlot;
  source: "builtin" | "host" | "plugin";
  visible?: (ctx: StageLayerResolveContext) => boolean;
}

export interface ResolvedStageLayer {
  blocksStageShortcuts?: boolean;
  builtinId?: BuiltinStageLayerId;
  hidden: boolean;
  id: string;
  opaqueSurface?: boolean;
  pointerMode: StageLayerPointerMode;
  region: StageLayerRegion;
  render: (ctx: StageLayerRenderContext) => ReactNode;
  slot: StageLayerSlot;
  source: "builtin" | "host" | "plugin";
  suppressed: boolean;
  zIndex: number;
}

export interface StageLayerResolutionResult {
  embeddedPluginStage: boolean;
  layers: ResolvedStageLayer[];
  modalBlocking: boolean;
  opaqueFullSurface: boolean;
  suppressedBuiltins: Set<BuiltinStageLayerId>;
}
