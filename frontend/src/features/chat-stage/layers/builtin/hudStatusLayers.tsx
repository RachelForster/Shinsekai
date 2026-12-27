import { ReactionBubble } from "../../components/ReactionBubble";
import {
  BusyLayer,
  EffectImageLayer,
  NotificationLayer,
  StatLayer,
  TokenUsageLayer,
} from "../../components/StageLayers";
import { defineBuiltinStageLayers } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(
  ({ controller: { dialogPlayback, modals, stage, state, viewModel } }) => [
    {
      builtinId: "busy",
      id: "builtin:busy",
      modes: { miniAvatar: false },
      order: 10,
      pointerMode: "hitbox",
      render: ({ hidden }) => <BusyLayer hidden={hidden} kind={viewModel.busyKind} text={viewModel.busyText} />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.busy && !miniAvatarActive && Boolean(viewModel.busyText),
    },
    {
      builtinId: "notification",
      id: "builtin:notification",
      modes: { miniAvatar: false },
      order: 20,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <NotificationLayer
          hidden={hidden}
          kind={viewModel.notificationText ? viewModel.notificationKind : "error"}
          spritesVisible={viewModel.layers.sprites && stage.stageSprites.length > 0}
          text={viewModel.notificationText || viewModel.watchingNotice}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        !miniAvatarActive &&
        ((viewModel.layers.notification && Boolean(viewModel.notificationText)) || Boolean(viewModel.watchingNotice)),
    },
    {
      builtinId: "stats",
      id: "builtin:stats",
      modes: { miniAvatar: false },
      order: 30,
      pointerMode: "none",
      render: () => <StatLayer stats={viewModel.stats} />,
      slot: "hud",
      source: "builtin",
      // A phone shows the stats on its top bar's button, and in the panel that button opens.
      visible: ({ miniAvatarActive }) => !miniAvatarActive && !stage.phoneLayoutActive && viewModel.stats.length > 0,
    },
    {
      builtinId: "token-usage",
      id: "builtin:token-usage",
      modes: { miniAvatar: false },
      order: 40,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <TokenUsageLayer
          coversStage={stage.phoneLayoutActive}
          hidden={hidden}
          onClose={() => modals.setTokenUsageOpen(false)}
          text={viewModel.tokenUsageText}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => stage.tokenUsageVisible && !miniAvatarActive,
    },
    {
      builtinId: "reaction-bubble",
      id: "builtin:reaction-bubble",
      modes: { miniAvatar: false, replay: false },
      order: 50,
      pointerMode: "none",
      render: ({ hidden }) => (
        <ReactionBubble
          hidden={hidden}
          reaction={viewModel.spriteReaction}
          slotCount={stage.spriteSlotCount}
          sprites={stage.stageSprites}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive, replayActive }) =>
        !miniAvatarActive &&
        !replayActive &&
        viewModel.status !== "streaming" &&
        viewModel.status !== "speaking" &&
        !dialogPlayback.typingDialog &&
        Boolean(viewModel.spriteReaction?.text),
    },
    {
      builtinId: "effect-image",
      id: "builtin:effect-image",
      modes: { miniAvatar: false },
      order: 60,
      pointerMode: "none",
      render: () => <EffectImageLayer effect={state.effectImage} />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && Boolean(state.effectImage?.url),
    },
  ],
);
