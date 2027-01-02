import { render, screen } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveStageLayers } from "../../../features/chat-stage/layers/resolver";
import {
  StageLayerProvider,
  useRegisterStageLayer,
  useRegisteredStageLayers,
} from "../../../features/chat-stage/layers/StageLayerContext";
import { StageLayerHost } from "../../../features/chat-stage/layers/StageLayerHost";
import type { StageLayerDefinition } from "../../../features/chat-stage/layers/types";

function Harness({
  extraLayers = [],
  includeCrashingHostLayer = false,
}: {
  extraLayers?: StageLayerDefinition[];
  includeCrashingHostLayer?: boolean;
}) {
  return (
    <StageLayerProvider extraLayers={extraLayers}>
      <HarnessInner includeCrashingHostLayer={includeCrashingHostLayer} />
    </StageLayerProvider>
  );
}

function HarnessInner({ includeCrashingHostLayer }: { includeCrashingHostLayer: boolean }) {
  const registered = useRegisteredStageLayers();
  const [failedLayerIds, setFailedLayerIds] = useState<Set<string>>(() => new Set());
  const [crashActive, setCrashActive] = useState(includeCrashingHostLayer);

  const dynamicHudLayer = useMemo<StageLayerDefinition>(
    () => ({
      id: "hook-hud-chip",
      slot: "hud",
      source: "host",
      order: 25,
      pointerMode: "auto",
      region: { kind: "dock", anchor: "top-right", width: "220px", height: "48px" },
      render: () => <button type="button">Hook HUD Chip</button>,
    }),
    [],
  );
  useRegisterStageLayer(dynamicHudLayer);

  const crashingLayer = useMemo<StageLayerDefinition | null>(() => {
    if (!crashActive) {
      return null;
    }
    return {
      id: "crashing-host-scene",
      slot: "scene",
      source: "host",
      order: 60,
      pointerMode: "none",
      replaces: ["sprites"],
      render: () => {
        throw new Error("boom in stage slot");
      },
    };
  }, [crashActive]);
  useRegisterStageLayer(crashingLayer);

  const baseLayers: StageLayerDefinition[] = useMemo(
    () => [
      {
        id: "builtin-sprites",
        builtinId: "sprites",
        slot: "scene",
        source: "builtin",
        order: 50,
        pointerMode: "none",
        render: () => <div>Builtin Sprites</div>,
      },
      {
        id: "rect-hud",
        slot: "hud",
        source: "host",
        order: 10,
        pointerMode: "none",
        region: { kind: "rect", left: 16, top: 24, width: 180, height: 64 },
        render: () => <div>Rect HUD</div>,
      },
    ],
    [],
  );

  const resolution = useMemo(
    () =>
      resolveStageLayers([...baseLayers, ...registered], {
        cgActive: false,
        failedLayerIds,
        miniAvatarActive: false,
        replayActive: false,
      }),
    [baseLayers, failedLayerIds, registered],
  );

  return (
    <div>
      <button type="button" onClick={() => setCrashActive(true)}>
        Trigger Crash
      </button>
      <div className="chat-stage" data-stage-layered="true">
        <StageLayerHost
          onLayerError={(layerId) =>
            setFailedLayerIds((current) => {
              const next = new Set(current);
              next.add(layerId);
              return next;
            })
          }
          resolvedLayers={resolution.layers}
        />
      </div>
    </div>
  );
}

describe("StageLayerHost and StageLayerProvider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders extraLayers and useRegisterStageLayer entries in Z-order with hitbox and region metadata", () => {
    const extraLayer: StageLayerDefinition = {
      id: "prop-underlay",
      slot: "underlay",
      source: "host",
      order: 15,
      pointerMode: "auto",
      region: { kind: "safe" },
      render: () => <div>Prop Underlay</div>,
    };

    const { container } = render(<Harness extraLayers={[extraLayer]} />);

    const layerEls = Array.from(container.querySelectorAll<HTMLElement>(".chat-stage__slot-layer"));
    expect(layerEls.map((el) => el.dataset.stageLayerId)).toEqual([
      "prop-underlay",
      "builtin-sprites",
      "rect-hud",
      "hook-hud-chip",
    ]);
    expect(layerEls.map((el) => el.style.zIndex)).toEqual(["315", "450", "810", "825"]);

    const underlayEl = layerEls[0];
    expect(underlayEl.dataset.pointerMode).toBe("auto");
    expect(underlayEl.dataset.chatStageHitbox).toBe("true");
    expect(underlayEl.dataset.regionKind).toBe("safe");

    const rectEl = layerEls[2];
    expect(rectEl.dataset.pointerMode).toBe("none");
    expect(rectEl.dataset.chatStageHitbox).toBeUndefined();
    expect(rectEl.style.left).toBe("16px");
    expect(rectEl.style.top).toBe("24px");
    expect(rectEl.style.width).toBe("180px");
    expect(rectEl.style.height).toBe("64px");

    const hudEl = layerEls[3];
    expect(hudEl.dataset.regionAnchor).toBe("top-right");
    expect(hudEl.style.width).toBe("220px");
    expect(hudEl.style.height).toBe("48px");
    expect(screen.getByRole("button", { name: "Hook HUD Chip" })).toBeInTheDocument();
  });

  it("isolates a throwing custom layer via ErrorBoundary and restores its replaced built-in layer", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(<Harness includeCrashingHostLayer />);

    // ErrorBoundary catches crashing-host-scene, invokes onLayerError, and restores builtin-sprites.
    expect(errorSpy).toHaveBeenCalled();
    expect(screen.getByText("Builtin Sprites")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hook HUD Chip" })).toBeInTheDocument();
  });
});
