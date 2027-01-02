import { ScreenSharePreflightDialog } from "../../components/ScreenSharePreflightDialog";
import { ScreenShareSettingsDialog } from "../../components/ScreenShareSettingsDialog";
import { defineBuiltinStageLayers } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(({ controller: { screenShare, state } }) => [
  {
    builtinId: "screen-share-settings",
    id: "builtin:screen-share-settings",
    order: 85,
    pointerMode: "hitbox",
    render: () => (
      <ScreenShareSettingsDialog
        capturePaused={screenShare.capturePaused}
        currentScene={state.perception?.rpCache?.currentScene}
        framePrivacy={state.perception?.framePrivacy}
        ocrEnabled={Boolean(state.perception?.ocrEnabled)}
        onCapturePausedChange={screenShare.setCapturePaused}
        onClose={() => screenShare.setScreenSettingsOpen(false)}
        onScopeChange={screenShare.changeOcrScope}
        playbackAudio={screenShare.playbackAudio}
        proactiveEnabled={state.perception?.proactiveEnabled ?? true}
        scope={screenShare.ocrScope}
        stream={screenShare.screenShareStream!}
      />
    ),
    slot: "drawer",
    source: "builtin",
    visible: () => Boolean(screenShare.screenSettingsOpen && screenShare.screenShareStream),
  },
  {
    builtinId: "screen-share-preflight",
    id: "builtin:screen-share-preflight",
    order: 70,
    pointerMode: "hitbox",
    render: () => (
      <ScreenSharePreflightDialog
        errorDetail={screenShare.screenSharePreflight.errorDetail}
        errorKind={screenShare.screenSharePreflight.errorKind}
        health={screenShare.screenSharePreflight.health}
        installingPackage={screenShare.screenSharePreflight.installingPackage}
        localServer={screenShare.screenSharePreflight.localServer}
        mode={screenShare.preflightMode}
        onCancel={screenShare.screenSharePreflight.close}
        onPrepareAndStart={() => void screenShare.screenSharePreflight.prepareAndStart()}
        onProceedToShare={screenShare.screenSharePreflight.proceedToShare}
        onRetry={() => void screenShare.screenSharePreflight.retry()}
        open={screenShare.screenSharePreflightOpen}
        phase={screenShare.screenSharePreflight.phase}
        setup={screenShare.screenSharePreflight.setup}
        setupTask={screenShare.screenSharePreflight.setupTask}
        status={screenShare.screenSharePreflight.status}
      />
    ),
    slot: "modal",
    source: "builtin",
    visible: () => screenShare.screenSharePreflightOpen,
  },
]);
