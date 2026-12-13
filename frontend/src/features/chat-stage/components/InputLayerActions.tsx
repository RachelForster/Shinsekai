import type { ReactNode } from "react";
import { Camera, Crop, FileText, ImagePlus, Plus, Send } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { ChatAttachmentInput, PluginActionRunContext } from "../../../shared/platform/types";
import type { PluginInsertMode, PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import { IconButton } from "../../../shared/ui";
import { InputLayerPluginPanelItems } from "./InputLayerPluginActions";

export function InputLayerAttachmentStack({
  disabled,
  onPickAttachments,
  onTakePhoto,
  onTakeScreenshot,
}: {
  disabled: boolean;
  onPickAttachments: (kind: ChatAttachmentInput["kind"]) => void;
  onTakePhoto?: () => void;
  onTakeScreenshot?: () => void;
}) {
  const { t } = useI18n();
  const actionCount = 2 + (onTakePhoto ? 1 : 0) + (onTakeScreenshot ? 1 : 0);
  return (
    <div
      aria-label={t("chat.input.attachments")}
      className="input-layer__attachment-stack"
      data-action-count={String(actionCount)}
      data-has-camera={onTakePhoto ? "true" : undefined}
      data-has-screenshot={onTakeScreenshot ? "true" : undefined}
      role="group"
    >
      <IconButton
        className="input-layer__attachment-button"
        disabled={disabled}
        label={t("chat.input.attachImage")}
        onClick={() => onPickAttachments("image")}
      >
        <ImagePlus aria-hidden className="icon-button__icon" />
      </IconButton>
      {onTakePhoto ? (
        <IconButton
          className="input-layer__attachment-button"
          disabled={disabled}
          label={t("chat.input.takePhoto")}
          onClick={onTakePhoto}
        >
          <Camera aria-hidden className="icon-button__icon" />
        </IconButton>
      ) : null}
      {onTakeScreenshot ? (
        <IconButton
          className="input-layer__attachment-button"
          disabled={disabled}
          label={t("chat.input.screenshot")}
          onClick={onTakeScreenshot}
        >
          <Crop aria-hidden className="icon-button__icon" />
        </IconButton>
      ) : null}
      <IconButton
        className="input-layer__attachment-button"
        disabled={disabled}
        label={t("chat.input.attachFile")}
        onClick={() => onPickAttachments("file")}
      >
        <FileText aria-hidden className="icon-button__icon" />
      </IconButton>
    </div>
  );
}

export function InputLayerPillActions({
  canSubmit,
  disabled,
  locked,
  onInsertPluginText,
  onOpenPluginPage,
  onPanelOpenChange,
  onPickAttachments,
  onSubmit,
  onTakePhoto,
  onTakeScreenshot,
  panelOpen,
  pluginContext,
  voice,
}: {
  canSubmit: boolean;
  disabled: boolean;
  locked: boolean;
  onInsertPluginText: (insertText: string, mode: PluginInsertMode) => void;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
  onPanelOpenChange: (updater: (current: boolean) => boolean) => void;
  onPickAttachments: (kind: ChatAttachmentInput["kind"]) => void;
  onSubmit: () => void | Promise<void>;
  onTakePhoto?: () => void;
  onTakeScreenshot?: () => void;
  panelOpen: boolean;
  pluginContext: PluginActionRunContext;
  /** Voice input as a panel entry, where the row itself has no room for its button. */
  voice?: { active: boolean; disabled: boolean; icon: ReactNode; label: string; onToggle: () => void };
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="input-layer__pill-actions" role="group">
        <IconButton
          className="input-layer__quick-submit"
          disabled={!canSubmit}
          label={t("chat.input.send")}
          onClick={() => void onSubmit()}
        >
          <Send aria-hidden className="icon-button__icon" />
        </IconButton>
        <IconButton
          aria-expanded={panelOpen}
          className="input-layer__extra-toggle"
          disabled={locked}
          label={t("chat.input.moreActions")}
          onClick={() => onPanelOpenChange((current) => !current)}
        >
          <Plus aria-hidden className="icon-button__icon" />
        </IconButton>
      </div>
      <div
        aria-hidden={!panelOpen}
        className="input-layer__panel"
        data-open={panelOpen ? "true" : "false"}
        role="group"
      >
        <button
          className="input-layer__panel-button"
          disabled={disabled}
          onClick={() => {
            onPanelOpenChange(() => false);
            onPickAttachments("image");
          }}
          tabIndex={panelOpen ? undefined : -1}
          type="button"
        >
          <ImagePlus aria-hidden className="input-layer__panel-icon" />
          <span>{t("chat.input.attachImage")}</span>
        </button>
        {onTakePhoto ? (
          <button
            className="input-layer__panel-button"
            disabled={disabled}
            onClick={() => {
              onPanelOpenChange(() => false);
              onTakePhoto();
            }}
            tabIndex={panelOpen ? undefined : -1}
            type="button"
          >
            <Camera aria-hidden className="input-layer__panel-icon" />
            <span>{t("chat.input.takePhoto")}</span>
          </button>
        ) : null}
        {onTakeScreenshot ? (
          <button
            className="input-layer__panel-button"
            disabled={disabled}
            onClick={() => {
              onPanelOpenChange(() => false);
              onTakeScreenshot();
            }}
            tabIndex={panelOpen ? undefined : -1}
            type="button"
          >
            <Crop aria-hidden className="input-layer__panel-icon" />
            <span>{t("chat.input.screenshot")}</span>
          </button>
        ) : null}
        <button
          className="input-layer__panel-button"
          disabled={disabled}
          onClick={() => {
            onPanelOpenChange(() => false);
            onPickAttachments("file");
          }}
          tabIndex={panelOpen ? undefined : -1}
          type="button"
        >
          <FileText aria-hidden className="input-layer__panel-icon" />
          <span>{t("chat.input.attachFile")}</span>
        </button>
        {voice ? (
          <button
            aria-pressed={voice.active}
            className="input-layer__panel-button input-layer__panel-voice"
            data-active={voice.active ? "true" : "false"}
            disabled={voice.disabled}
            onClick={voice.onToggle}
            tabIndex={panelOpen ? undefined : -1}
            type="button"
          >
            <span className="input-layer__panel-icon">{voice.icon}</span>
            <span>{voice.label}</span>
          </button>
        ) : null}
        <InputLayerPluginPanelItems
          context={pluginContext}
          disabled={disabled}
          onAfterRun={() => onPanelOpenChange(() => false)}
          onInsertText={onInsertPluginText}
          onOpenPluginPage={onOpenPluginPage}
          panelOpen={panelOpen}
        />
      </div>
    </>
  );
}
