import { useState, type MouseEvent } from "react";

import { useI18n } from "../../../../shared/i18n";
import type { ChatAttachmentInput, ChatTurnOptions, ChatTurnState } from "../../../../shared/platform/types";
import { DialogStageControls } from "../../components/DialogStageControls";
import { InputLayer } from "../../components/InputLayer";
import { TopStageTools } from "../../components/TopStageTools";

const HOSHINA_PREVIEW_SPRITE_URL = new URL(
  "../../../../../../assets/starter/hoshina/hoshina_01_greeting.webp",
  import.meta.url,
).href;

export type PreviewBackdropId = "night" | "daylight" | "sunset" | "transparent";

export function PreviewBackdrop({
  backdrop,
  inspectActive = false,
  onSelectGlobal,
  showSprite,
}: {
  backdrop: PreviewBackdropId;
  inspectActive?: boolean;
  onSelectGlobal?: () => void;
  showSprite: boolean;
}) {
  const [spriteError, setSpriteError] = useState(false);

  return (
    <div
      className={`chat-theme-preview__backdrop chat-theme-preview__backdrop--${backdrop}${
        inspectActive ? " is-inspect-global" : ""
      }`}
      onClick={onSelectGlobal}
    >
      {backdrop === "night" ? (
        <>
          <span aria-hidden className="chat-theme-preview__stars" />
          <span aria-hidden className="chat-theme-preview__moon" />
          <span aria-hidden className="chat-theme-preview__skyline" />
        </>
      ) : null}
      {backdrop !== "transparent" ? <span aria-hidden className="chat-theme-preview__horizon" /> : null}
      {showSprite ? (
        <div aria-hidden className="chat-theme-preview__sprite-wrap">
          {!spriteError ? (
            <img
              alt=""
              className="chat-theme-preview__sprite-img"
              data-preview-character="hoshina"
              onError={() => setSpriteError(true)}
              src={HOSHINA_PREVIEW_SPRITE_URL}
            />
          ) : (
            <span className="chat-theme-preview__sprite-fallback" />
          )}
        </div>
      ) : null}
    </div>
  );
}

const ignore = () => undefined;
const ignoreAsync = async () => undefined;

/** Clicks inside a live stage part never reach it in the preview: they only pick an editor section. */
function capturePick(pick: (target: Element) => void) {
  return (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    pick(event.target as Element);
  };
}

/** The live top tools, so the pill in the preview is the one a real chat shows. */
export function PreviewTopTools({ inspectActive, onInspect }: { inspectActive: boolean; onInspect?: () => void }) {
  const { t } = useI18n();
  return (
    <div
      className="chat-theme-preview__part"
      data-inspect-ring={inspectActive ? "true" : "false"}
      onClickCapture={capturePick(() => onInspect?.())}
    >
      <TopStageTools
        hidden={false}
        onCloseDesktopWindow={ignoreAsync}
        onOpenPluginPage={ignore}
        onOpenRuntimeMode={ignore}
        onOpenWorkspace={ignore}
        onThemePickerOpenChange={ignore}
        onTokenUsageOpenChange={ignore}
        standaloneDesktopWindow={false}
        status={t("chat.theme.customizer.previewDialog")}
        themePickerOpen={false}
        tokenUsageAvailable={false}
        tokenUsageOpen={false}
        transportMode="websocket"
        transportState="connected"
      />
    </div>
  );
}

const PREVIEW_TURN_OPTIONS: ChatTurnOptions = { batchEnabled: false, batchIdleSeconds: 3, interruptEnabled: true };
const PREVIEW_TURN_STATE: ChatTurnState = {
  enabled: false,
  pendingCount: 0,
  remainingSeconds: null,
  scheduled: false,
  typing: false,
};

/**
 * The live dialog toolbar itself, so the preview shows every button a real chat has. Clicks are
 * caught before they reach the buttons: in the preview they only pick the toolbar section.
 */
export function PreviewToolbar({
  collapse = false,
  inspectActive,
  mobile = false,
  onInspect,
}: {
  collapse?: boolean;
  mobile?: boolean;
  inspectActive: boolean;
  onInspect?: () => void;
}) {
  const { t } = useI18n();
  const handleClickCapture = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onInspect?.();
  };

  return (
    <div
      className={`chat-theme-preview__toolbar${inspectActive ? " chat-theme-preview__inspect-ring" : ""}`}
      onClickCapture={handleClickCapture}
    >
      <DialogStageControls
        asrEnabled={false}
        auto={false}
        bgmVolume={1}
        closeLabel={t("chat.toolbar.close")}
        collapse={collapse}
        configOpen={false}
        effectVolume={1}
        hidden={false}
        hideCloseButton
        locked
        longPressTalk={false}
        mobile={mobile}
        onAutoChange={ignore}
        onBgmVolumeChange={ignore}
        onCancelBatch={ignore}
        onCloseSurface={ignore}
        onCommand={ignore}
        onConfigOpenChange={ignore}
        onEffectVolumeChange={ignore}
        onFlushBatch={ignore}
        onLockedChange={ignore}
        onLongPressTalkChange={ignore}
        onOpenHistory={ignore}
        onOpenPluginPage={ignore}
        onOpenScreenSettings={ignore}
        onToggleScreenShare={ignore}
        onToggleVideoCall={ignore}
        onTurnOptionsChange={ignore}
        showAsrControl={false}
        turnOptions={PREVIEW_TURN_OPTIONS}
        turnState={PREVIEW_TURN_STATE}
      />
    </div>
  );
}

const NO_ATTACHMENTS: ChatAttachmentInput[] = [];
const NO_MESSAGES: string[] = [];

/** The live input bar, with whatever layout the theme asks for. */
export function PreviewInput({
  inspectInput,
  inspectSend,
  layout,
  onInspectInput,
  phone,
  onInspectSend,
}: {
  inspectInput: boolean;
  inspectSend: boolean;
  layout: "default" | "pill";
  onInspectInput?: () => void;
  onInspectSend?: () => void;
  phone: boolean;
}) {
  return (
    <div
      className="chat-theme-preview__part"
      data-inspect-ring={inspectInput ? "true" : "false"}
      data-inspect-send={inspectSend ? "true" : "false"}
      onClickCapture={capturePick((target) => {
        if (target.closest(".input-layer__send, .input-layer__quick-submit")) {
          onInspectSend?.();
        } else {
          onInspectInput?.();
        }
      })}
    >
      <InputLayer
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={NO_ATTACHMENTS}
        batchEnabled={false}
        disabled={false}
        hidden={false}
        inputLayout={layout}
        onChange={ignore}
        onCommand={ignore}
        onFlushBatch={ignore}
        onInputActivity={ignore}
        onPickAttachments={ignore}
        onRemoveAttachment={ignore}
        onSubmit={ignore}
        phoneRow={phone}
        previousMessages={NO_MESSAGES}
        value=""
      />
    </div>
  );
}
