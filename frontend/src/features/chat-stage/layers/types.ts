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

export type PluginReplaceableStageLayerId =
  | "background"
  | "cg"
  | "ambient-back"
  | "sprites"
  | "ambient-front"
  | "scrim"
  | "reaction-bubble"
  | "stats";

/**
 * Built-in stage layer identifier. New built-in layers live under
 * `layers/builtin/*.tsx` and self-register without updating this type;
 * plugin-replaceable targets remain explicitly enumerated above.
 */
export type BuiltinStageLayerId = PluginReplaceableStageLayerId | (string & {});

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
