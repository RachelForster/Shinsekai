import { TaskCardLayer } from "../../task-cards/TaskCardLayer";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(() => ({
  // Above the dialog and the controls, so a confirmation stays clickable where they overlap.
  builtinId: "task-cards",
  id: "builtin:task-cards",
  modes: { miniAvatar: false, replay: false },
  order: 70,
  pointerMode: "hitbox",
  render: () => <TaskCardLayer />,
  slot: "hud",
  source: "builtin",
  visible: ({ miniAvatarActive, replayActive }) => !miniAvatarActive && !replayActive,
}));
