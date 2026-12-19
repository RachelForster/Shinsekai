import { ArrowLeft } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type {
  ImThreadContext,
  ImThreadSummary,
  ImVoiceFrequency,
  ImWarmupResult,
} from "../../../shared/platform/types";
import { getImControllersBySlot } from "../registry";
import type { ImControllerContext } from "../types";
import { ImActionButton } from "./ImActionButton";
import { ImSettingsPopover } from "./popovers/ImSettingsPopover";

export interface ImHeaderProps {
  activeThread: ImThreadSummary | null;
  context: ImThreadContext | null;
  controllerContext: ImControllerContext;
  onBackToList: () => void;
  onClearHistory: () => void;
  onClosePopover: () => void;
  onOpenThreadSettings: () => void;
  onTriggerProactive: () => void;
  onUpdateVoiceFrequency: (value: ImVoiceFrequency) => void;
  onUpdateProactive: (patch: {
    memoryEnabled?: boolean;
    proactiveAllowCalls?: boolean;
    proactiveEnabled?: boolean;
    proactiveIntervalSec?: number;
  }) => void;
  ttsWarming: boolean;
  warmupInfo: ImWarmupResult | null;
}

export function ImHeader({
  activeThread,
  context,
  controllerContext,
  onBackToList,
  onClearHistory,
  onClosePopover,
  onOpenThreadSettings,
  onTriggerProactive,
  onUpdateProactive,
  onUpdateVoiceFrequency,
  ttsWarming,
  warmupInfo,
}: ImHeaderProps) {
  const { t } = useI18n();
  const headerControllers = getImControllersBySlot("header");
  const { asrRecording, asrTranscribing, callState, screenSharing, sending, typingSpeaker } = controllerContext;

  const statusText = !activeThread
    ? ""
    : callState.status === "ringing"
      ? t("im.call.ringingBanner", { caller: callState.caller || activeThread.characters[0] || "" })
      : callState.status === "active"
        ? t(callState.mode === "video" ? "im.call.videoTitle" : "im.call.voiceTitle")
        : screenSharing
          ? t("im.header.sharingScreen")
          : sending || Boolean(typingSpeaker)
            ? t("im.header.typing")
            : asrRecording || asrTranscribing
              ? t("im.header.listening")
              : t("im.header.online");

  const title = activeThread
    ? activeThread.title || activeThread.characters.join(" · ") || t("conversation.untitled")
    : t("im.header.selectConversation");
  const charactersLabel = activeThread?.characters.join(" · ") || "";
  const showCharactersLabel = Boolean(
    activeThread &&
    charactersLabel &&
    (activeThread.chatType === "group" || activeThread.characters.length > 1 || charactersLabel !== title),
  );

  return (
    <header className="im-header">
      <div className="im-header__identity">
        <button
          aria-label={t("im.sidebar.backToList")}
          className="im-header__back-btn"
          onClick={onBackToList}
          type="button"
        >
          <ArrowLeft aria-hidden size={17} />
        </button>
        <div className="im-header__title-group">
          <h2 className="im-header__title">{title}</h2>
          {activeThread ? (
            <div className="im-header__status-row">
              <span aria-hidden className="im-header__status-dot" data-online="true" />
              <span className="im-header__status-text">{statusText}</span>
              {showCharactersLabel ? <span className="im-header__characters">{charactersLabel}</span> : null}
            </div>
          ) : null}
        </div>
      </div>

      <div aria-label={t("im.settings.title")} className="im-header__actions" role="toolbar">
        {headerControllers.map((controller) => (
          <ImActionButton controller={controller} ctx={controllerContext} key={controller.id} />
        ))}
      </div>

      {controllerContext.openPopover === "more" && activeThread ? (
        <ImSettingsPopover
          activeThread={activeThread}
          context={context}
          onClearHistory={() => {
            onClosePopover();
            onClearHistory();
          }}
          onClose={onClosePopover}
          onOpenThreadSettings={() => {
            onClosePopover();
            onOpenThreadSettings();
          }}
          onTriggerProactive={onTriggerProactive}
          onUpdateProactive={onUpdateProactive}
          onUpdateVoiceFrequency={onUpdateVoiceFrequency}
          ttsWarming={ttsWarming}
          warmupInfo={warmupInfo}
        />
      ) : null}
    </header>
  );
}
