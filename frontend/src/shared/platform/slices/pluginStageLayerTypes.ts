export type PluginStageLayerSlot = "backdrop" | "cg" | "underlay" | "scene" | "midground" | "hud" | "floating";

export type PluginStageLayerPointerMode = "auto" | "none";

export type PluginStageLayerChrome = "auto" | "bar" | "pill" | "none";

export type PluginStageLayerDockAnchor =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "left"
  | "right"
  | "center";

export type PluginStageLayerRegion =
  | { kind: "full" }
  | { kind: "safe" }
  | { kind: "dock"; anchor: PluginStageLayerDockAnchor; width?: string; height?: string }
  | { kind: "rect"; left: number; top: number; width: number; height: number };

export interface PluginStageLayerOptions {
  chrome?: PluginStageLayerChrome;
  keepMounted?: boolean;
  opaqueSurface?: boolean;
  order?: number;
  pointerMode?: PluginStageLayerPointerMode;
  region?: PluginStageLayerRegion;
  replaces?: string[];
  slot?: PluginStageLayerSlot;
}

export interface PluginPagePresentation {
  chrome?: PluginStageLayerChrome;
  keepMounted?: boolean;
  mode: "overlay" | "layer";
  opaqueSurface?: boolean;
  order?: number;
  pageId: string;
  payload: Record<string, unknown>;
  pluginId: string;
  pointerMode?: PluginStageLayerPointerMode;
  presentationId: string;
  region?: PluginStageLayerRegion;
  replaces?: string[];
  slot?: PluginStageLayerSlot;
}
