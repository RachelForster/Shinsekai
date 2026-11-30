import { History, ImagePlus, Mic, Palette, Plus, RotateCcw, Send, Settings, SlidersHorizontal } from "lucide-react";
import { useState, type MouseEvent } from "react";

import { useI18n } from "../../../../shared/i18n";
import { Button, IconButton, TextArea, TextInput, ThemeFrame, ToolbarButton } from "../../../../shared/ui";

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

export function PreviewTopTools({ inspectActive, onInspect }: { inspectActive: boolean; onInspect?: () => void }) {
  const { t } = useI18n();
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (onInspect) {
      event.stopPropagation();
      onInspect();
    }
  };

  return (
    <div
      aria-label={t("chat.toolbar.tools")}
      className={`top-stage-tools${inspectActive ? " chat-theme-preview__inspect-ring" : ""}`}
      data-auto-hide="false"
      data-transport-mode="ws"
      data-transport-state="connected"
      data-visible="true"
      onClick={handleClick}
      role="toolbar"
    >
      <ThemeFrame prefix="chat-toolbar" />
      <div className="top-stage-tools__status">
        <span className="top-stage-tools__transport">WebSocket</span>
        <span className="top-stage-tools__state">{t("chat.theme.customizer.previewDialog")}</span>
      </div>
      <div className="top-stage-tools__controls">
        <IconButton className="top-stage-tools__button" label={t("chat.toolbar.openHistory")} onClick={onInspect}>
          <History aria-hidden className="icon-button__icon" />
        </IconButton>
        <IconButton className="top-stage-tools__button" label={t("chat.theme.open")} onClick={onInspect}>
          <Palette aria-hidden className="icon-button__icon" />
        </IconButton>
        <IconButton className="top-stage-tools__button" label={t("chat.toolbar.config")} onClick={onInspect}>
          <Settings aria-hidden className="icon-button__icon" />
        </IconButton>
      </div>
    </div>
  );
}

export function PreviewToolbar({ inspectActive, onInspect }: { inspectActive: boolean; onInspect?: () => void }) {
  const { t } = useI18n();
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (onInspect) {
      event.stopPropagation();
      onInspect();
    }
  };

  return (
    <div
      className={`dialog-stage-controls${inspectActive ? " chat-theme-preview__inspect-ring" : ""}`}
      data-density="full"
      data-locked="true"
      onClick={handleClick}
    >
      <div className="dialog-stage-controls__surface">
        <ThemeFrame prefix="chat-toolbar" />
        <div className="dialog-stage-controls__rail" role="toolbar">
          <ToolbarButton
            className="dialog-stage-controls__button"
            icon={<History aria-hidden className="button__icon" />}
            onClick={() => onInspect?.()}
          >
            {t("chat.actionBar.history")}
          </ToolbarButton>
          <ToolbarButton
            className="dialog-stage-controls__button"
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={() => onInspect?.()}
          >
            {t("chat.actionBar.reroll")}
          </ToolbarButton>
          <ToolbarButton
            className="dialog-stage-controls__button"
            icon={<SlidersHorizontal aria-hidden className="button__icon" />}
            onClick={() => onInspect?.()}
          >
            {t("chat.actionBar.config")}
          </ToolbarButton>
        </div>
      </div>
    </div>
  );
}

export function PreviewInput({
  inspectInput,
  inspectSend,
  layout,
  onInspectInput,
  onInspectSend,
}: {
  inspectInput: boolean;
  inspectSend: boolean;
  layout: "default" | "pill";
  onInspectInput?: () => void;
  onInspectSend?: () => void;
}) {
  const { t } = useI18n();
  const pill = layout === "pill";

  const handleContainerClick = (event: MouseEvent<HTMLElement>) => {
    if (onInspectInput) {
      event.stopPropagation();
      onInspectInput();
    }
  };

  const handleSendClick = (event: MouseEvent<HTMLElement>) => {
    if (onInspectSend) {
      event.stopPropagation();
      onInspectSend();
    }
  };

  return (
    <div
      className={`input-layer${inspectInput ? " chat-theme-preview__inspect-ring" : ""}`}
      data-auto-hide="false"
      data-layout={layout}
      data-visible="true"
      onClick={handleContainerClick}
    >
      <ThemeFrame prefix="chat-input" />
      {pill ? (
        <button aria-label="Mic" className="input-layer__press icon-button" type="button">
          <Mic aria-hidden className="icon-button__icon" />
        </button>
      ) : null}

      <div className="input-layer__field">
        {pill ? (
          <TextInput
            className="input-layer__input input-layer__input--single"
            placeholder={t("chat.theme.customizer.previewInputPlaceholder")}
            readOnly
          />
        ) : (
          <TextArea
            className="input-layer__input"
            placeholder={t("chat.theme.customizer.previewInputPlaceholder")}
            readOnly
          />
        )}
        {!pill ? (
          <Button
            className={`input-layer__send${inspectSend ? " chat-theme-preview__inspect-ring" : ""}`}
            icon={<Send aria-hidden className="button__icon" />}
            onClick={handleSendClick}
            variant="primary"
          >
            {t("chat.theme.customizer.previewSendLabel")}
          </Button>
        ) : null}
      </div>

      {pill ? (
        <div className="input-layer__pill-actions" role="group">
          <IconButton
            className={`input-layer__quick-submit${inspectSend ? " chat-theme-preview__inspect-ring" : ""}`}
            label={t("chat.theme.customizer.previewSendLabel")}
            onClick={handleSendClick}
          >
            <Send aria-hidden className="icon-button__icon" />
          </IconButton>
          <IconButton className="input-layer__extra-toggle" label={t("chat.input.moreActions")}>
            <Plus aria-hidden className="icon-button__icon" />
          </IconButton>
        </div>
      ) : (
        <>
          <div aria-hidden className="input-layer__attachment-stack">
            <button className="input-layer__attachment-button icon-button" type="button">
              <ImagePlus aria-hidden className="icon-button__icon" />
            </button>
          </div>
          <div aria-hidden className="input-layer__voice-stack">
            <button className="input-layer__voice-button icon-button" type="button">
              <Mic aria-hidden className="icon-button__icon" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
