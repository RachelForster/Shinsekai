import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from "react";

import type { ResolvedStageLayer, StageLayerRegion } from "./types";

interface StageLayerErrorBoundaryProps {
  children: ReactNode;
  layerId: string;
  onError?: (layerId: string) => void;
}

interface StageLayerErrorBoundaryState {
  hasError: boolean;
}

class StageLayerErrorBoundary extends Component<StageLayerErrorBoundaryProps, StageLayerErrorBoundaryState> {
  state: StageLayerErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): StageLayerErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: StageLayerErrorBoundaryProps) {
    if (prevProps.layerId !== this.props.layerId && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Stage layer "${this.props.layerId}" crashed:`, error, info.componentStack);
    this.props.onError?.(this.props.layerId);
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function buildLayerStyle(zIndex: number, region: StageLayerRegion): CSSProperties {
  const style: CSSProperties = { zIndex };
  if (region.kind === "dock") {
    if (region.width) style.width = region.width;
    if (region.height) style.height = region.height;
  } else if (region.kind === "rect") {
    style.left = `${region.left}px`;
    style.top = `${region.top}px`;
    style.width = `${region.width}px`;
    style.height = `${region.height}px`;
  }
  return style;
}

export interface StageLayerHostProps {
  onLayerError?: (layerId: string) => void;
  resolvedLayers: readonly ResolvedStageLayer[];
}

function StageLayerSlotContent({ layer }: { layer: ResolvedStageLayer }) {
  return (
    <>
      {layer.render({
        hidden: layer.hidden,
        slot: layer.slot,
        suppressed: layer.suppressed,
        zIndex: layer.zIndex,
      })}
    </>
  );
}

export function StageLayerHost({ onLayerError, resolvedLayers }: StageLayerHostProps) {
  return (
    <>
      {resolvedLayers.map((layer) => (
        <div
          aria-hidden={layer.hidden ? "true" : undefined}
          className="chat-stage__slot-layer"
          data-chat-stage-hitbox={layer.pointerMode === "auto" && !layer.hidden ? "true" : undefined}
          data-pointer-mode={layer.pointerMode}
          data-region-anchor={layer.region.kind === "dock" ? layer.region.anchor : undefined}
          data-region-kind={layer.region.kind}
          data-stage-layer-id={layer.id}
          data-stage-layer-source={layer.source}
          data-stage-slot={layer.slot}
          hidden={layer.hidden}
          key={layer.id}
          style={buildLayerStyle(layer.zIndex, layer.region)}
        >
          {layer.source === "builtin" ? (
            <StageLayerSlotContent layer={layer} />
          ) : (
            <StageLayerErrorBoundary layerId={layer.id} onError={onLayerError}>
              <StageLayerSlotContent layer={layer} />
            </StageLayerErrorBoundary>
          )}
        </div>
      ))}
    </>
  );
}
