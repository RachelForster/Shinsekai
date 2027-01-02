import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ChatStagePageController } from "../../../features/chat-stage/controllers/useChatStagePageController";
import { stageLayer } from "../../../features/chat-stage/layers/builtin/historyDialogLayer";
import { resolveStageLayers } from "../../../features/chat-stage/layers/resolver";
import { StageLayerHost } from "../../../features/chat-stage/layers/StageLayerHost";
import type { StageLayerDefinition } from "../../../features/chat-stage/layers/types";
import { I18nProvider } from "../../../shared/i18n";

vi.mock("../../../shared/plugin/PluginSlot", () => ({ PluginSlot: () => null }));

const historyEntries = [
  { id: "h-1", role: "assistant", text: "Mio: hello" },
  { id: "h-2", role: "assistant", text: "Mio: goodbye" },
];

function Stage({ open, visit }: { open: boolean; visit: number }) {
  const controller = {
    commands: { historyLoading: false },
    historyReplay: { historyDialogOpen: open, historyVisit: visit },
    pluginOverlay: {},
    stage: {},
    state: { historyEntries, sessionId: "session-1" },
    viewModel: { userDisplayName: "Hero" },
  } as unknown as ChatStagePageController;
  const { layers } = resolveStageLayers([stageLayer({ controller, t: (key) => key }) as StageLayerDefinition], {
    cgActive: false,
    miniAvatarActive: false,
    replayActive: !open,
  });
  return (
    <I18nProvider language="en">
      <StageLayerHost resolvedLayers={layers} />
    </I18nProvider>
  );
}

describe("the history on the stage", () => {
  it("keeps its search and place behind a replay, and starts afresh on a new visit", async () => {
    const { container, rerender } = render(<Stage open visit={1} />);
    const search = () => screen.getByRole("searchbox", { name: "Search history" });
    const list = () => container.querySelector<HTMLElement>(".chat-history-dialog__body")!;
    fireEvent.change(search(), { target: { value: "good" } });
    list().scrollTop = 120;
    fireEvent.scroll(list());

    rerender(<Stage open={false} visit={1} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(<Stage open visit={1} />);
    expect(search()).toHaveValue("good");
    await waitFor(() => expect(list().scrollTop).toBe(120));

    rerender(<Stage open={false} visit={1} />);
    rerender(<Stage open visit={2} />);
    expect(search()).toHaveValue("");
    expect(list().scrollTop).toBe(0);
  });
});
