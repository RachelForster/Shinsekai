import { TaskCardLayer } from "../../task-cards/TaskCardLayer";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller: { modals, stage } }) => ({
  // Above the dialog and the controls, so a confirmation stays clickable where they overlap.
  builtinId: "task-cards",
  id: "builtin:task-cards",
  modes: { miniAvatar: false, replay: false },
  order: 70,
  pointerMode: "hitbox",
  render: () => <TaskCardLayer phoneLayout={stage.phoneLayoutActive} work={modals.agentWork} />,
  slot: "hud",
  source: "builtin",
  visible: ({ miniAvatarActive, replayActive }) => !miniAvatarActive && !replayActive,
}));
