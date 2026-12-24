import { Play, Volume2 } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import { DEFAULT_TYPEWRITER_CPS } from "../../../../shared/theme/chatTheme";
import { Button, useToast } from "../../../../shared/ui";
import { AssetSlotField, NineSliceAssetFields } from "./AssetFields";
import type { EditorSectionContextProps } from "./EditorSectionsGeneral";
import {
  ColorAlphaField,
  RadiusPresetField,
  RangeField,
  SelectField,
  ShadowPresetField,
  SurfaceBackgroundField,
} from "./SurfaceFields";

export function InputSection({
  assets,
  draft,
  onClearBlockFields,
  onPatchBlock,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const input = draft.tokens.input ?? {};

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SelectField
          label={t("chat.theme.customizer.layout")}
          onChange={(value) => onPatchBlock("input", { layout: value })}
          onClear={() => onClearBlockFields("input", ["layout"])}
          showClear={input.layout !== undefined}
          value={input.layout ?? "default"}
        >
          <option value="default">{t("chat.theme.customizer.layoutDefault")}</option>
          <option value="pill">{t("chat.theme.customizer.layoutPill")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.sendPlacement")}
          onChange={(value) => onPatchBlock("input", { sendPlacement: value })}
          onClear={() => onClearBlockFields("input", ["sendPlacement"])}
          showClear={input.sendPlacement !== undefined}
          value={input.sendPlacement ?? "outside"}
        >
          <option value="outside">{t("chat.theme.customizer.sendOutside")}</option>
          <option value="inside">{t("chat.theme.customizer.sendInside")}</option>
        </SelectField>
        <RangeField
          isOverridden={typeof input.maxWidthPx === "number"}
          label={t("chat.theme.customizer.maxWidth")}
          max={900}
          min={320}
          onChange={(maxWidthPx) => onPatchBlock("input", { maxWidthPx })}
          onClear={() => onClearBlockFields("input", ["maxWidthPx"])}
          step={10}
          suffix="px"
          value={input.maxWidthPx ?? 640}
        />
        <RangeField
          isOverridden={typeof input.bottomInsetPx === "number"}
          label={t("chat.theme.customizer.bottomInset")}
          max={96}
          min={0}
          onChange={(bottomInsetPx) => onPatchBlock("input", { bottomInsetPx })}
          onClear={() => onClearBlockFields("input", ["bottomInsetPx"])}
          suffix="px"
          value={input.bottomInsetPx ?? 12}
        />
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => onPatchBlock("input", { background })}
          onClear={() => onClearBlockFields("input", ["background"])}
          value={input.background ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => onPatchBlock("input", { color })}
          onClear={() => onClearBlockFields("input", ["color"])}
          value={input.color ?? ""}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => onPatchBlock("input", { borderColor })}
          onClear={() => onClearBlockFields("input", ["borderColor"])}
          value={input.borderColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => onPatchBlock("input", { borderRadius })}
          onClear={() => onClearBlockFields("input", ["borderRadius"])}
          value={input.borderRadius ?? ""}
        />
        <SurfaceBackgroundField
          fallback="rgba(255, 255, 255, 0.06)"
          label={t("chat.theme.customizer.fieldBackground")}
          onChange={(fieldBackground) => onPatchBlock("input", { fieldBackground })}
          onClear={() => onClearBlockFields("input", ["fieldBackground"])}
          value={input.fieldBackground ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.fieldBorderRadius")}
          onChange={(fieldBorderRadius) => onPatchBlock("input", { fieldBorderRadius })}
          onClear={() => onClearBlockFields("input", ["fieldBorderRadius"])}
          placeholder="5px"
          value={input.fieldBorderRadius ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => onPatchBlock("input", { boxShadow })}
          onClear={() => onClearBlockFields("input", ["boxShadow"])}
          value={input.boxShadow ?? ""}
        />
        <SurfaceBackgroundField
          fallback="rgba(255, 255, 255, 0.24)"
          label={t("chat.theme.customizer.inputTopLine")}
          onChange={(topLine) => onPatchBlock("input", { topLine })}
          onClear={() => onClearBlockFields("input", ["topLine"])}
          value={input.topLine ?? ""}
        />
        <AssetSlotField
          assets={assets}
          kind="image"
          label={t("chat.theme.customizer.microphoneImage")}
          onClear={() => onClearBlockFields("input", ["microphoneImage"])}
          onSelectPath={(microphoneImage) => onPatchBlock("input", { microphoneImage })}
          onUploadFile={(file) => {
            const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".svg";
            void Promise.resolve(onStageUploadAsset(file, `assets/mic-icon${ext.toLowerCase()}`)).then((relPath) => {
              if (relPath) {
                onPatchBlock("input", { microphoneImage: relPath });
              }
            });
          }}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          value={input.microphoneImage ?? ""}
        />
      </div>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.advancedAssetsGroup")}</summary>
        <NineSliceAssetFields
          assets={assets}
          block={input}
          onClearFields={(fields) => onClearBlockFields("input", fields)}
          onPatch={(patch) => onPatchBlock("input", patch)}
          onUploadAsset={onStageUploadAsset}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          slotPrefix="input"
        />
      </details>
    </div>
  );
}

export function SendSection({
  assets,
  draft,
  onClearBlockFields,
  onPatchBlock,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const send = draft.tokens.send ?? {};

  return (
    <div className="chat-theme-customizer__field-grid">
      <SurfaceBackgroundField
        fallback="#d4788e"
        label={t("chat.theme.customizer.background")}
        onChange={(background) => onPatchBlock("send", { background })}
        onClear={() => onClearBlockFields("send", ["background"])}
        value={send.background ?? ""}
      />
      <ColorAlphaField
        fallback="#ffffff"
        label={t("chat.theme.customizer.textColor")}
        onChange={(color) => onPatchBlock("send", { color })}
        onClear={() => onClearBlockFields("send", ["color"])}
        value={send.color ?? ""}
      />
      <ColorAlphaField
        fallback="#ffffff"
        label={t("chat.theme.customizer.borderColor")}
        onChange={(borderColor) => onPatchBlock("send", { borderColor })}
        onClear={() => onClearBlockFields("send", ["borderColor"])}
        value={send.borderColor ?? ""}
      />
      <RadiusPresetField
        label={t("chat.theme.customizer.borderRadius")}
        onChange={(borderRadius) => onPatchBlock("send", { borderRadius })}
        onClear={() => onClearBlockFields("send", ["borderRadius"])}
        placeholder="999px"
        value={send.borderRadius ?? ""}
      />
      <RangeField
        isOverridden={typeof send.padding === "number"}
        label={t("chat.theme.customizer.padding")}
        max={72}
        min={8}
        onChange={(padding) => onPatchBlock("send", { padding })}
        onClear={() => onClearBlockFields("send", ["padding"])}
        suffix="px"
        value={send.padding ?? 12}
      />
      <ShadowPresetField
        kind="box"
        label={t("chat.theme.customizer.boxShadow")}
        onChange={(boxShadow) => onPatchBlock("send", { boxShadow })}
        onClear={() => onClearBlockFields("send", ["boxShadow"])}
        value={send.boxShadow ?? ""}
      />
      <AssetSlotField
        assets={assets}
        kind="image"
        label={t("chat.theme.customizer.sendArtwork")}
        onClear={() => onClearBlockFields("send", ["backgroundImage"])}
        onSelectPath={(backgroundImage) => onPatchBlock("send", { backgroundImage })}
        onUploadFile={(file) => {
          const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".svg";
          void Promise.resolve(onStageUploadAsset(file, `assets/send-btn${ext.toLowerCase()}`)).then((relPath) => {
            if (relPath) {
              onPatchBlock("send", { backgroundImage: relPath });
            }
          });
        }}
        pendingAssets={pendingAssets}
        resolveAssetUrl={resolveAssetUrl}
        value={send.backgroundImage ?? ""}
      />
    </div>
  );
}

export function ToolbarSection({
  assets,
  draft,
  onClearBlockFields,
  onPatchBlock,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const toolbar = draft.tokens.toolbar ?? {};

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SelectField
          label={t("chat.theme.customizer.placement")}
          onChange={(value) => onPatchBlock("toolbar", { placement: value })}
          onClear={() => onClearBlockFields("toolbar", ["placement"])}
          showClear={toolbar.placement !== undefined}
          value={toolbar.placement ?? "input"}
        >
          <option value="dialog-top">{t("chat.theme.customizer.toolbarPlacementDialogTop")}</option>
          <option value="input">{t("chat.theme.customizer.toolbarPlacementInput")}</option>
          <option value="input-top">{t("chat.theme.customizer.toolbarPlacementInputTop")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.toolbarReveal")}
          onChange={(value) => onPatchBlock("toolbar", { reveal: value })}
          onClear={() => onClearBlockFields("toolbar", ["reveal"])}
          showClear={toolbar.reveal !== undefined}
          value={toolbar.reveal ?? "always"}
        >
          <option value="always">{t("chat.theme.customizer.toolbarRevealAlways")}</option>
          <option value="hover">{t("chat.theme.customizer.toolbarRevealHover")}</option>
        </SelectField>
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => onPatchBlock("toolbar", { background })}
          onClear={() => onClearBlockFields("toolbar", ["background"])}
          value={toolbar.background ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => onPatchBlock("toolbar", { color })}
          onClear={() => onClearBlockFields("toolbar", ["color"])}
          value={toolbar.color ?? ""}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => onPatchBlock("toolbar", { borderColor })}
          onClear={() => onClearBlockFields("toolbar", ["borderColor"])}
          value={toolbar.borderColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => onPatchBlock("toolbar", { borderRadius })}
          onClear={() => onClearBlockFields("toolbar", ["borderRadius"])}
          placeholder="999px"
          value={toolbar.borderRadius ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => onPatchBlock("toolbar", { boxShadow })}
          onClear={() => onClearBlockFields("toolbar", ["boxShadow"])}
          value={toolbar.boxShadow ?? ""}
        />
      </div>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.advancedAssetsGroup")}</summary>
        <NineSliceAssetFields
          assets={assets}
          block={toolbar}
          onClearFields={(fields) => onClearBlockFields("toolbar", fields)}
          onPatch={(patch) => onPatchBlock("toolbar", patch)}
          onUploadAsset={onStageUploadAsset}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          slotPrefix="toolbar"
        />
      </details>
    </div>
  );
}

export function TypewriterSection({
  assets,
  draft,
  onClearTypewriterFields,
  onPatchTypewriter,
  onReplayTyping,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps & {
  onReplayTyping: () => void;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const typewriter = draft.tokens.typewriter ?? {};
  const soundUrl = typewriter.sound ? resolveAssetUrl(typewriter.sound) : "";

  const handleTestSound = () => {
    if (!soundUrl) {
      return;
    }
    try {
      const audio = new Audio(soundUrl);
      void audio.play().catch((error) => {
        showToast({ kind: "error", message: String(error), title: t("common.operationFailed") });
      });
    } catch (error) {
      showToast({ kind: "error", message: String(error), title: t("common.operationFailed") });
    }
  };

  return (
    <div className="chat-theme-customizer__field-grid">
      <RangeField
        isOverridden={typeof typewriter.cps === "number"}
        label={t("chat.theme.customizer.typewriterSpeed")}
        max={200}
        min={1}
        onChange={(cps) => onPatchTypewriter({ cps })}
        onClear={() => onClearTypewriterFields(["cps"])}
        suffix=" cps"
        value={typewriter.cps ?? DEFAULT_TYPEWRITER_CPS}
      />
      <div className="chat-theme-customizer__field chat-theme-customizer__typewriter-actions">
        <Button
          className="chat-theme-customizer__compact-btn"
          icon={<Play aria-hidden className="button__icon" />}
          onClick={onReplayTyping}
        >
          {t("chat.theme.customizer.typewriterReplay")}
        </Button>
        <Button
          className="chat-theme-customizer__compact-btn"
          disabled={!soundUrl}
          icon={<Volume2 aria-hidden className="button__icon" />}
          onClick={handleTestSound}
        >
          {t("chat.theme.customizer.typewriterTestSound")}
        </Button>
      </div>
      <AssetSlotField
        assets={assets}
        kind="audio"
        label={t("chat.theme.customizer.typewriterSound")}
        onClear={() => onClearTypewriterFields(["sound"])}
        onSelectPath={(sound) => onPatchTypewriter({ sound })}
        onUploadFile={(file) => {
          void Promise.resolve(onStageUploadAsset(file, `assets/${file.name}`)).then((relPath) => {
            if (relPath) {
              onPatchTypewriter({ sound: relPath });
            }
          });
        }}
        pendingAssets={pendingAssets}
        resolveAssetUrl={resolveAssetUrl}
        value={typewriter.sound ?? ""}
      />
    </div>
  );
}
