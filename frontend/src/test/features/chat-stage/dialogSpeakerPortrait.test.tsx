import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DialogLayer } from "../../../features/chat-stage/components/StageDialogLayer";

const visualMock = vi.fn();
const transitionMock = vi.fn();

vi.mock("../../../modules/character-visual", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../modules/character-visual")>();
  return {
    ...actual,
    CharacterVisual: (props: Record<string, unknown>) => {
      visualMock(props);
      return <div data-testid="mock-speaker-visual" />;
    },
    TransitionMedia: (props: Record<string, unknown>) => {
      transitionMock(props);
      return <div data-testid="mock-speaker-transition" />;
    },
  };
});

describe("DialogLayer speakerPortrait rendering", () => {
  it("routes static speaker portraits with mouthSync / transitions through Portrait + TransitionMedia", () => {
    transitionMock.mockClear();
    const { getByTestId } = render(
      <DialogLayer
        canAdvance={false}
        characterName="Rin"
        hidden={false}
        speakerPortrait={{
          applyMode: "play",
          characterName: "Rin",
          crop: { x: 0.5, y: 0.2, zoom: 1.5 },
          kind: "static",
          mouthSync: "/media/rin.mouth.json",
          transitions: [{ fromUrl: "/media/rin_a.png", url: "/media/rin_b.webm" }],
          url: "/media/rin.png",
          voiceCharacterName: "Rin",
        }}
        text="Hello"
        typing={false}
      />,
    );

    expect(getByTestId("mock-speaker-transition")).toBeTruthy();
    expect(transitionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        voiceCharacterName: "Rin",
      }),
    );
  });

  it("renders Live2D / 3D speaker portraits through CharacterVisual", () => {
    visualMock.mockClear();
    const { getByTestId } = render(
      <DialogLayer
        canAdvance={false}
        characterName="Mio"
        hidden={false}
        speakerAttention="responding"
        speakerPortrait={{
          applyMode: "play",
          avatarType: "live2d",
          characterName: "Mio",
          framing: { heightRatio: 0.32, verticalPosition: 0.06 },
          id: "mio-l2d",
          kind: "model",
          label: "Mio",
          modelUrl: "/api/avatar/file?model_path=mio.model3.json&path=mio.model3.json",
          url: "/api/avatar/file?model_path=mio.model3.json&path=happy.exp3.json",
          voiceCharacterName: "Mio",
        }}
        text="Hello"
        typing={false}
      />,
    );

    expect(getByTestId("mock-speaker-visual")).toBeTruthy();
    expect(visualMock).toHaveBeenCalledWith(
      expect.objectContaining({
        active: true,
        attention: "responding",
        hitbox: false,
        voiceCharacterName: "Mio",
      }),
    );
  });

  it("suppresses speakerPortrait when playerPortrait is present", () => {
    visualMock.mockClear();
    const { container } = render(
      <DialogLayer
        canAdvance={false}
        characterName="Player"
        hidden={false}
        playerPortrait={{ characterName: "Player", crop: { x: 0.5, y: 0.2, zoom: 1 }, url: "/media/player.png" }}
        speakerPortrait={{
          avatarType: "live2d",
          characterName: "Mio",
          id: "mio-l2d",
          kind: "model",
          label: "Mio",
          modelUrl: "/api/avatar/file?model_path=mio.model3.json&path=mio.model3.json",
          url: "",
        }}
        text="Hi"
        typing={false}
      />,
    );

    expect(container.querySelector(".dialog-layer__player-portrait")).not.toBeNull();
    expect(container.querySelector(".dialog-layer__speaker-portrait")).toBeNull();
    expect(visualMock).not.toHaveBeenCalled();
  });
});
