import { useI18n } from "../../../../shared/i18n";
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

export function DialogSection({
  assets,
  draft,
  onClearBlockFields,
  onPatchBlock,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const dialog = draft.tokens.dialog ?? {};
  const decorSlot = (field: "overlayImage" | "overlayImage2" | "ctcImage", label: string) => (
    <AssetSlotField
      assets={assets}
      kind="image"
      label={label}
      onClear={() => onClearBlockFields("dialog", [field])}
      onSelectPath={(relPath) => onPatchBlock("dialog", { [field]: relPath })}
      onUploadFile={(file) => {
        const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".png";
        void Promise.resolve(onStageUploadAsset(file, `assets/dialog-${field}${ext.toLowerCase()}`)).then((relPath) => {
          if (relPath) {
            onPatchBlock("dialog", { [field]: relPath });
          }
        });
      }}
      pendingAssets={pendingAssets}
      resolveAssetUrl={resolveAssetUrl}
      value={dialog[field] ?? ""}
    />
  );

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SelectField
          label={t("chat.theme.customizer.chrome")}
          onChange={(value) => onPatchBlock("dialog", { chrome: value })}
          onClear={() => onClearBlockFields("dialog", ["chrome"])}
          showClear={dialog.chrome !== undefined}
          value={dialog.chrome ?? "panel"}
        >
          <option value="panel">{t("chat.theme.customizer.chromePanel")}</option>
          <option value="none">{t("chat.theme.customizer.chromeNone")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.sheen")}
          onChange={(value) => onPatchBlock("dialog", { sheen: value })}
          onClear={() => onClearBlockFields("dialog", ["sheen"])}
          showClear={dialog.sheen !== undefined}
          value={dialog.sheen ?? "default"}
        >
          <option value="default">{t("chat.theme.customizer.sheenDefault")}</option>
          <option value="none">{t("chat.theme.customizer.sheenNone")}</option>
        </SelectField>
        <RangeField
          isOverridden={typeof dialog.backdropBlurPx === "number"}
          label={t("chat.theme.customizer.backdropBlur")}
          max={32}
          min={0}
          onChange={(backdropBlurPx) => onPatchBlock("dialog", { backdropBlurPx })}
          onClear={() => onClearBlockFields("dialog", ["backdropBlurPx"])}
          suffix="px"
          value={dialog.backdropBlurPx ?? 14}
        />
        <ColorAlphaField
          fallback="#d4788e"
          label={t("chat.theme.customizer.ctcColor")}
          onChange={(ctcColor) => onPatchBlock("dialog", { ctcColor })}
          onClear={() => onClearBlockFields("dialog", ["ctcColor"])}
          value={dialog.ctcColor ?? ""}
        />
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => onPatchBlock("dialog", { background })}
          onClear={() => onClearBlockFields("dialog", ["background"])}
          value={dialog.background ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => onPatchBlock("dialog", { color })}
          onClear={() => onClearBlockFields("dialog", ["color"])}
          value={dialog.color ?? ""}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => onPatchBlock("dialog", { borderColor })}
          onClear={() => onClearBlockFields("dialog", ["borderColor"])}
          value={dialog.borderColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => onPatchBlock("dialog", { borderRadius })}
          onClear={() => onClearBlockFields("dialog", ["borderRadius"])}
          value={dialog.borderRadius ?? ""}
        />
        <SelectField
          label={t("chat.theme.customizer.align")}
          onChange={(value) => onPatchBlock("dialog", { textAlign: value })}
          onClear={() => onClearBlockFields("dialog", ["textAlign"])}
          showClear={dialog.textAlign !== undefined}
          value={dialog.textAlign ?? "center"}
        >
          <option value="left">{t("chat.theme.customizer.alignLeft")}</option>
          <option value="center">{t("chat.theme.customizer.alignCenter")}</option>
          <option value="right">{t("chat.theme.customizer.alignRight")}</option>
          <option value="justify">{t("chat.theme.customizer.alignJustify")}</option>
        </SelectField>
        <RangeField
          isOverridden={typeof dialog.textSizePx === "number"}
          label={t("chat.theme.customizer.fontSize")}
          max={64}
          min={12}
          onChange={(textSizePx) => onPatchBlock("dialog", { textSizePx })}
          onClear={() => onClearBlockFields("dialog", ["textSizePx"])}
          suffix="px"
          value={dialog.textSizePx ?? 17}
        />
        <RangeField
          isOverridden={typeof dialog.textWeight === "number"}
          label={t("chat.theme.customizer.fontWeight")}
          max={900}
          min={300}
          onChange={(textWeight) => onPatchBlock("dialog", { textWeight })}
          onClear={() => onClearBlockFields("dialog", ["textWeight"])}
          step={100}
          value={dialog.textWeight ?? 400}
        />
        <RangeField
          isOverridden={typeof dialog.lineHeight === "number"}
          label={t("chat.theme.customizer.lineHeight")}
          max={2.4}
          min={1.2}
          onChange={(lineHeight) => onPatchBlock("dialog", { lineHeight })}
          onClear={() => onClearBlockFields("dialog", ["lineHeight"])}
          step={0.05}
          value={dialog.lineHeight ?? 1.9}
        />
        <RangeField
          isOverridden={typeof dialog.letterSpacingEm === "number"}
          label={t("chat.theme.customizer.letterSpacing")}
          max={0.15}
          min={-0.02}
          onChange={(letterSpacingEm) => onPatchBlock("dialog", { letterSpacingEm })}
          onClear={() => onClearBlockFields("dialog", ["letterSpacingEm"])}
          step={0.005}
          suffix="em"
          value={dialog.letterSpacingEm ?? 0.01}
        />
        <RangeField
          isOverridden={typeof dialog.widthPct === "number"}
          label={t("chat.theme.customizer.widthPct")}
          max={100}
          min={30}
          onChange={(widthPct) => onPatchBlock("dialog", { widthPct })}
          onClear={() => onClearBlockFields("dialog", ["widthPct"])}
          suffix="%"
          value={dialog.widthPct ?? 86}
        />
        <RangeField
          isOverridden={typeof dialog.heightPx === "number"}
          label={t("chat.theme.customizer.height")}
          max={260}
          min={96}
          onChange={(heightPx) => onPatchBlock("dialog", { heightPx })}
          onClear={() => onClearBlockFields("dialog", ["heightPx"])}
          suffix="px"
          value={dialog.heightPx ?? 166}
        />
        <RangeField
          isOverridden={typeof dialog.padding === "number"}
          label={t("chat.theme.customizer.padding")}
          max={72}
          min={8}
          onChange={(padding) => onPatchBlock("dialog", { padding })}
          onClear={() => onClearBlockFields("dialog", ["padding"])}
          suffix="px"
          value={dialog.padding ?? 24}
        />
        <RangeField
          isOverridden={typeof dialog.paddingInlinePx === "number"}
          label={t("chat.theme.customizer.paddingInline")}
          max={128}
          min={8}
          onChange={(paddingInlinePx) => onPatchBlock("dialog", { paddingInlinePx })}
          onClear={() => onClearBlockFields("dialog", ["paddingInlinePx"])}
          suffix="px"
          value={dialog.paddingInlinePx ?? 24}
        />
        <RangeField
          isOverridden={typeof dialog.offsetY === "number"}
          label={t("chat.theme.customizer.offsetY")}
          max={240}
          min={-240}
          onChange={(offsetY) => onPatchBlock("dialog", { offsetY })}
          onClear={() => onClearBlockFields("dialog", ["offsetY"])}
          step={4}
          suffix="px"
          value={dialog.offsetY ?? 0}
        />
        <RangeField
          isOverridden={typeof dialog.nameInputGapVh === "number"}
          label={t("chat.theme.customizer.nameInputGap")}
          max={32}
          min={12}
          onChange={(nameInputGapVh) => onPatchBlock("dialog", { nameInputGapVh })}
          onClear={() => onClearBlockFields("dialog", ["nameInputGapVh"])}
          step={1}
          suffix="svh"
          value={dialog.nameInputGapVh ?? 22}
        />
        <ShadowPresetField
          kind="text"
          label={t("chat.theme.customizer.textShadow")}
          onChange={(textShadow) => onPatchBlock("dialog", { textShadow })}
          onClear={() => onClearBlockFields("dialog", ["textShadow"])}
          value={dialog.textShadow ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => onPatchBlock("dialog", { boxShadow })}
          onClear={() => onClearBlockFields("dialog", ["boxShadow"])}
          value={dialog.boxShadow ?? ""}
        />
      </div>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.decorGroup")}</summary>
        <div className="chat-theme-customizer__field-grid">
          {decorSlot("overlayImage", t("chat.theme.customizer.overlayImage"))}
          {decorSlot("overlayImage2", t("chat.theme.customizer.overlayImage2"))}
          <RangeField
            isOverridden={typeof dialog.overlayOpacity === "number"}
            label={t("chat.theme.customizer.overlayOpacity")}
            max={1}
            min={0}
            onChange={(overlayOpacity) => onPatchBlock("dialog", { overlayOpacity })}
            onClear={() => onClearBlockFields("dialog", ["overlayOpacity"])}
            step={0.05}
            value={dialog.overlayOpacity ?? 1}
          />
          {decorSlot("ctcImage", t("chat.theme.customizer.ctcImage"))}
        </div>
      </details>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.advancedAssetsGroup")}</summary>
        <NineSliceAssetFields
          assets={assets}
          block={dialog}
          onClearFields={(fields) => onClearBlockFields("dialog", fields)}
          onPatch={(patch) => onPatchBlock("dialog", patch)}
          onUploadAsset={onStageUploadAsset}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          slotPrefix="dialog"
        />
      </details>
    </div>
  );
}
