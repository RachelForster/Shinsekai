import { ArrowLeft, BookOpenText, Brain, Volume2 } from "lucide-react";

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

  const templateLabel = context?.templateName || activeThread?.templateName || "";
  const ttsProviderLabel = warmupInfo?.provider || context?.ttsProvider || "";
  const ttsConfigured = Boolean(warmupInfo?.configured ?? context?.ttsConfigured);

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
              {activeThread.characters.length > 0 ? (
                <span className="im-header__characters">{activeThread.characters.join(" · ")}</span>
              ) : null}
              <button
                className="im-header__context-chip"
                onClick={onOpenThreadSettings}
                title={context?.templateScenario || t("im.threadSettings.title")}
                type="button"
              >
                <BookOpenText aria-hidden size={11} />
                <span>
                  {templateLabel ? t("im.header.templateBadge", { name: templateLabel }) : t("im.header.noTemplate")}
                </span>
              </button>
              <span
                className="im-header__meta-chip"
                data-enabled={context?.sharedMemoryAvailable !== false ? "true" : "false"}
                title={t("im.settings.sharedMemoryHint")}
              >
                <Brain aria-hidden size={11} />
                <span>
                  {t(
                    context?.sharedMemoryAvailable === false ? "im.header.sharedMemoryOff" : "im.header.sharedMemoryOn",
                  )}
                </span>
              </span>
              {ttsWarming ? (
                <span className="im-header__meta-chip" data-enabled="true">
                  <Volume2 aria-hidden size={11} />
                  <span>{t("im.header.ttsWarming")}</span>
                </span>
              ) : ttsConfigured && ttsProviderLabel ? (
                <span className="im-header__meta-chip" data-enabled="true">
                  <Volume2 aria-hidden size={11} />
                  <span>{t("im.header.ttsReady", { provider: ttsProviderLabel })}</span>
                </span>
              ) : null}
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
