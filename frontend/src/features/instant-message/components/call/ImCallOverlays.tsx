import { useI18n } from "../../../../shared/i18n";
import { AlertDialog, RegionScreenshotDialog } from "../../../../shared/ui";
import type { InstantMessageSession } from "../../hooks/useInstantMessageSession";
import { ImHistoryDialog } from "../dialogs/ImHistoryDialog";
import { ImIncomingCallModal } from "./ImIncomingCallModal";
import { ImQuickCreateDialog } from "../dialogs/ImQuickCreateDialog";
import { ImThreadSettingsDialog } from "../dialogs/ImThreadSettingsDialog";

export interface ImCallOverlaysProps {
  session: InstantMessageSession;
}

export function ImCallOverlays({ session }: ImCallOverlaysProps) {
  const { t } = useI18n();

  const {
    acceptIncomingCall,
    activeMessages,
    activeThread,
    callState,
    characters,
    clearActiveMessages,
    confirmClearHistory,
    confirmRevertHistory,
    confirmRevertSeq,
    createAndSelectThread,
    creatingThread,
    deleteActiveThread,
    hangUpCall,
    historyOpen,
    media,
    quickCreateOpen,
    quickCreateTitle,
    savingSettings,
    setConfirmClearHistory,
    setConfirmRevertSeq,
    setHistoryOpen,
    setQuickCreateOpen,
    setQuickCreateTitle,
    setThreadSettingsOpen,
    templates,
    threadSettingsOpen,
    updateActiveThread,
    uploadFiles,
    voicePlayer,
  } = session;

  return (
    <>
      <ImIncomingCallModal
        call={callState}
        characters={characters}
        onAccept={() => void acceptIncomingCall()}
        onDecline={() => void hangUpCall("declined")}
      />

      <ImQuickCreateDialog
        characters={characters}
        creating={creatingThread}
        initialTitle={quickCreateTitle}
        onClose={() => {
          setQuickCreateOpen(false);
          setQuickCreateTitle("");
        }}
        onCreateThread={async (input) => {
          const created = await createAndSelectThread(input);
          if (created) {
            setQuickCreateOpen(false);
            setQuickCreateTitle("");
          }
        }}
        open={quickCreateOpen}
      />

      <ImThreadSettingsDialog
        characters={characters}
        onClose={() => setThreadSettingsOpen(false)}
        onDelete={deleteActiveThread}
        onSave={async (patch) => {
          const updated = await updateActiveThread(patch);
          if (updated) {
            setThreadSettingsOpen(false);
          }
        }}
        open={threadSettingsOpen}
        saving={savingSettings}
        templates={templates}
        thread={activeThread}
      />

      <ImHistoryDialog
        messages={activeMessages}
        onClose={() => {
          voicePlayer.stopVoicePlayback();
          setHistoryOpen(false);
        }}
        onCopyAll={session.handleCopyAllHistory}
        onRevertBeforeSeq={(seq) => setConfirmRevertSeq(seq)}
        onToggleVoice={(voiceId) => void voicePlayer.toggleVoicePlayback(voiceId)}
        open={historyOpen}
        playingVoiceId={voicePlayer.playingVoiceId}
        userDisplayName={activeThread?.playerCharacter || ""}
      />

      <AlertDialog
        body={t("im.settings.clearAfterHint")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("chat.clear.confirmAction")}
        onCancel={() => setConfirmClearHistory(false)}
        onConfirm={() => {
          setConfirmClearHistory(false);
          void clearActiveMessages();
        }}
        open={confirmClearHistory}
        title={t("chat.clear.confirmTitle")}
      />

      <AlertDialog
        body={t("chat.history.revertConfirmBody")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("chat.history.revertConfirmAction")}
        onCancel={() => setConfirmRevertSeq(null)}
        onConfirm={() => void confirmRevertHistory()}
        open={confirmRevertSeq != null}
        title={t("chat.history.revertConfirmTitle")}
      />

      {media.screenshotOpen ? (
        <RegionScreenshotDialog
          externalStream={media.screenSharing ? media.screenShareStream : null}
          initialCapture={media.initialScreenshotCapture}
          onClose={media.closeScreenshot}
          onConfirm={(file) => {
            media.closeScreenshot();
            void uploadFiles([file]);
          }}
          open={media.screenshotOpen}
        />
      ) : null}
    </>
  );
}
