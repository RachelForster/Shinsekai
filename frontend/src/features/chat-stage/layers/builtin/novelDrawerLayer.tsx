import { NovelChapterDrawer, parseNovelHud } from "../../components/NovelChapterDrawer";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller: { commands, modals, viewModel } }) => ({
  builtinId: "novel-drawer",
  id: "builtin:novel-drawer",
  order: 20,
  pointerMode: "hitbox",
  render: () => (
    <NovelChapterDrawer
      behavior={viewModel.behavior!}
      onClose={() => modals.setNovelDrawerOpen(false)}
      onSelectChapter={(chapterIndex) => {
        const commandId =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `jump-${Date.now()}`;
        modals.setNovelDrawerOpen(false);
        void commands.sendCommand({
          payload: {
            action: "jump_chapter",
            commandId,
            expectedStateVersion: viewModel.behavior!.stateVersion,
            payload: { chapterIndex },
          },
          type: "behavior-command",
        });
      }}
      open={modals.novelDrawerOpen}
    />
  ),
  slot: "drawer",
  source: "builtin",
  visible: () => Boolean(viewModel.behavior && parseNovelHud(viewModel.behavior) && modals.novelDrawerOpen),
}));
