import { useI18n } from "../../../../shared/i18n";
import { NineSliceAssetFields } from "./AssetFields";
import type { EditorSectionContextProps } from "./EditorSectionsGeneral";
import {
  ColorAlphaField,
  FontFamilyField,
  RadiusPresetField,
  RangeField,
  SelectField,
  ShadowPresetField,
  SurfaceBackgroundField,
  ToggleField,
} from "./SurfaceFields";

export type OptionPreviewState = "normal" | "hover" | "active";

export function NameSection({
  assets,
  draft,
  onClearBlockFields,
  onPatchBlock,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const name = draft.tokens.name ?? {};
  const customFamilies = (draft.tokens.fonts ?? []).map((font) => font.family.trim()).filter(Boolean);

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SelectField
          label={t("chat.theme.customizer.align")}
          onChange={(value) => onPatchBlock("name", { align: value })}
          onClear={() => onClearBlockFields("name", ["align"])}
          showClear={name.align !== undefined}
          value={name.align ?? "left"}
        >
          <option value="left">{t("chat.theme.customizer.alignLeft")}</option>
          <option value="center">{t("chat.theme.customizer.alignCenter")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.decoration")}
          onChange={(value) => onPatchBlock("name", { decoration: value })}
          onClear={() => onClearBlockFields("name", ["decoration"])}
          showClear={name.decoration !== undefined}
          value={name.decoration ?? "accent"}
        >
          <option value="none">{t("chat.theme.customizer.decNone")}</option>
          <option value="accent">{t("chat.theme.customizer.decAccent")}</option>
          <option value="arrow-fade">{t("chat.theme.customizer.decArrow")}</option>
          <option value="line-dots">{t("chat.theme.customizer.decDots")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.sheen")}
          onChange={(value) => onPatchBlock("name", { sheen: value })}
          onClear={() => onClearBlockFields("name", ["sheen"])}
          showClear={name.sheen !== undefined}
          value={name.sheen ?? "default"}
        >
          <option value="default">{t("chat.theme.customizer.sheenDefault")}</option>
          <option value="none">{t("chat.theme.customizer.sheenNone")}</option>
        </SelectField>
        <ToggleField
          checked={name.hideWhenStartOption === true}
          label={t("chat.theme.customizer.hideWhenStartOption")}
          onChange={(hideWhenStartOption) => onPatchBlock("name", { hideWhenStartOption })}
        />
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => onPatchBlock("name", { background })}
          onClear={() => onClearBlockFields("name", ["background"])}
          value={name.background ?? ""}
        />
        <ColorAlphaField
          fallback="#fff6f4"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => onPatchBlock("name", { color })}
          onClear={() => onClearBlockFields("name", ["color"])}
          value={name.color ?? ""}
        />
        <ColorAlphaField
          fallback="#d4788e"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => onPatchBlock("name", { borderColor })}
          onClear={() => onClearBlockFields("name", ["borderColor"])}
          value={name.borderColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => onPatchBlock("name", { borderRadius })}
          onClear={() => onClearBlockFields("name", ["borderRadius"])}
          value={name.borderRadius ?? ""}
        />
        <RangeField
          isOverridden={typeof name.overlapPx === "number"}
          label={t("chat.theme.customizer.overlap")}
          max={48}
          min={0}
          onChange={(overlapPx) => onPatchBlock("name", { overlapPx })}
          onClear={() => onClearBlockFields("name", ["overlapPx"])}
          suffix="px"
          value={name.overlapPx ?? 1}
        />
        <RangeField
          isOverridden={typeof name.padding === "number"}
          label={t("chat.theme.customizer.padding")}
          max={72}
          min={8}
          onChange={(padding) => onPatchBlock("name", { padding })}
          onClear={() => onClearBlockFields("name", ["padding"])}
          suffix="px"
          value={name.padding ?? 16}
        />
        <RangeField
          isOverridden={typeof name.textSizePx === "number"}
          label={t("chat.theme.customizer.fontSize")}
          max={56}
          min={12}
          onChange={(textSizePx) => onPatchBlock("name", { textSizePx })}
          onClear={() => onClearBlockFields("name", ["textSizePx"])}
          suffix="px"
          value={name.textSizePx ?? 15}
        />
        <RangeField
          isOverridden={typeof name.textWeight === "number"}
          label={t("chat.theme.customizer.fontWeight")}
          max={900}
          min={300}
          onChange={(textWeight) => onPatchBlock("name", { textWeight })}
          onClear={() => onClearBlockFields("name", ["textWeight"])}
          step={100}
          value={name.textWeight ?? 800}
        />
        <FontFamilyField
          customFamilies={customFamilies}
          label={t("chat.theme.customizer.fontFamily")}
          onChange={(fontFamily) => onPatchBlock("name", { fontFamily })}
          onClear={() => onClearBlockFields("name", ["fontFamily"])}
          value={name.fontFamily ?? ""}
        />
        <ShadowPresetField
          kind="text"
          label={t("chat.theme.customizer.textShadow")}
          onChange={(textShadow) => onPatchBlock("name", { textShadow })}
          onClear={() => onClearBlockFields("name", ["textShadow"])}
          value={name.textShadow ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => onPatchBlock("name", { boxShadow })}
          onClear={() => onClearBlockFields("name", ["boxShadow"])}
          value={name.boxShadow ?? ""}
        />
      </div>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.advancedAssetsGroup")}</summary>
        <NineSliceAssetFields
          assets={assets}
          block={name}
          onClearFields={(fields) => onClearBlockFields("name", fields)}
          onPatch={(patch) => onPatchBlock("name", patch)}
          onUploadAsset={onStageUploadAsset}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          slotPrefix="name"
        />
      </details>
    </div>
  );
}

export function OptionsSection({
  assets,
  draft,
  onClearBlockFields,
  onOptionStateChange,
  onPatchBlock,
  onStageUploadAsset,
  optionState,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps & {
  onOptionStateChange: (next: OptionPreviewState) => void;
  optionState: OptionPreviewState;
}) {
  const { t } = useI18n();
  const options = draft.tokens.options ?? {};
  const stateBlock =
    optionState === "hover" ? (options.hover ?? {}) : optionState === "active" ? (options.active ?? {}) : options;

  const patchStateVisual = (patch: Record<string, unknown>) => {
    if (optionState === "normal") {
      onPatchBlock("options", patch);
      return;
    }
    const prevState = (options[optionState] ?? {}) as Record<string, unknown>;
    onPatchBlock("options", { [optionState]: { ...prevState, ...patch } });
  };

  const clearStateFields = (fields: string[]) => {
    if (optionState === "normal") {
      onClearBlockFields("options", fields);
      return;
    }
    const prevState = { ...((options[optionState] ?? {}) as Record<string, unknown>) };
    for (const field of fields) {
      delete prevState[field];
    }
    if (Object.keys(prevState).length) {
      onPatchBlock("options", { [optionState]: prevState });
    } else {
      onClearBlockFields("options", [optionState]);
    }
  };

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__card-block">
        <div className="chat-theme-customizer__card-header">
          <strong>{t("chat.theme.customizer.optionStateGroup")}</strong>
          <div className="chat-theme-customizer__mode-pills" role="group">
            {(
              [
                { id: "normal", label: t("chat.theme.customizer.optionStateNormal") },
                { id: "hover", label: t("chat.theme.customizer.optionStateHover") },
                { id: "active", label: t("chat.theme.customizer.optionStateActive") },
              ] as const
            ).map((item) => (
              <button
                aria-pressed={optionState === item.id}
                className={`chat-theme-customizer__pill-btn${optionState === item.id ? " is-active" : ""}`}
                key={item.id}
                onClick={() => onOptionStateChange(item.id)}
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="chat-theme-customizer__field-grid">
          <SurfaceBackgroundField
            label={t("chat.theme.customizer.background")}
            onChange={(background) => patchStateVisual({ background })}
            onClear={() => clearStateFields(["background"])}
            value={stateBlock.background ?? ""}
          />
          <ColorAlphaField
            fallback="#f7f1f0"
            label={t("chat.theme.customizer.textColor")}
            onChange={(color) => patchStateVisual({ color })}
            onClear={() => clearStateFields(["color"])}
            value={stateBlock.color ?? ""}
          />
          <ColorAlphaField
            fallback="#ffffff"
            label={t("chat.theme.customizer.borderColor")}
            onChange={(borderColor) => patchStateVisual({ borderColor })}
            onClear={() => clearStateFields(["borderColor"])}
            value={stateBlock.borderColor ?? ""}
          />
          <RadiusPresetField
            label={t("chat.theme.customizer.borderRadius")}
            onChange={(borderRadius) => patchStateVisual({ borderRadius })}
            onClear={() => clearStateFields(["borderRadius"])}
            value={stateBlock.borderRadius ?? ""}
          />
          <ShadowPresetField
            kind="box"
            label={t("chat.theme.customizer.boxShadow")}
            onChange={(boxShadow) => patchStateVisual({ boxShadow })}
            onClear={() => clearStateFields(["boxShadow"])}
            value={stateBlock.boxShadow ?? ""}
          />
        </div>
      </div>

      <div className="chat-theme-customizer__field-grid">
        <SelectField
          label={t("chat.theme.customizer.placement")}
          onChange={(value) => onPatchBlock("options", { placement: value })}
          onClear={() => onClearBlockFields("options", ["placement"])}
          showClear={options.placement !== undefined}
          value={options.placement ?? "center"}
        >
          <option value="center">{t("chat.theme.customizer.placementCenter")}</option>
          <option value="right">{t("chat.theme.customizer.placementRight")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.widthMode")}
          onChange={(value) => onPatchBlock("options", { widthMode: value })}
          onClear={() => onClearBlockFields("options", ["widthMode"])}
          showClear={options.widthMode !== undefined}
          value={options.widthMode ?? "fixed"}
        >
          <option value="fixed">{t("chat.theme.customizer.widthModeFixed")}</option>
          <option value="content">{t("chat.theme.customizer.widthModeContent")}</option>
        </SelectField>
        <SelectField
          label={t("chat.theme.customizer.optionIcon")}
          onChange={(value) => onPatchBlock("options", { icon: value })}
          onClear={() => onClearBlockFields("options", ["icon"])}
          showClear={options.icon !== undefined}
          value={options.icon ?? "none"}
        >
          <option value="none">{t("chat.theme.customizer.optionIconNone")}</option>
          <option value="chat">{t("chat.theme.customizer.optionIconChat")}</option>
        </SelectField>
        <RangeField
          isOverridden={typeof options.gap === "number"}
          label={t("chat.theme.customizer.gap")}
          max={36}
          min={0}
          onChange={(gap) => onPatchBlock("options", { gap })}
          onClear={() => onClearBlockFields("options", ["gap"])}
          suffix="px"
          value={options.gap ?? 10}
        />
        {options.widthMode === "content" ? (
          <>
            <RangeField
              isOverridden={typeof options.minWidthVw === "number"}
              label={t("chat.theme.customizer.minWidthVw")}
              max={42}
              min={12}
              onChange={(minWidthVw) => onPatchBlock("options", { minWidthVw })}
              onClear={() => onClearBlockFields("options", ["minWidthVw"])}
              suffix="vw"
              value={options.minWidthVw ?? 18}
            />
            <RangeField
              isOverridden={typeof options.maxWidthVw === "number"}
              label={t("chat.theme.customizer.maxWidthVw")}
              max={60}
              min={20}
              onChange={(maxWidthVw) => onPatchBlock("options", { maxWidthVw })}
              onClear={() => onClearBlockFields("options", ["maxWidthVw"])}
              suffix="vw"
              value={options.maxWidthVw ?? 42}
            />
          </>
        ) : (
          <RangeField
            isOverridden={typeof options.widthPx === "number"}
            label={t("chat.theme.customizer.width")}
            max={720}
            min={260}
            onChange={(widthPx) => onPatchBlock("options", { widthPx })}
            onClear={() => onClearBlockFields("options", ["widthPx"])}
            step={10}
            suffix="px"
            value={options.widthPx ?? 460}
          />
        )}
        <RangeField
          isOverridden={typeof options.minHeightPx === "number"}
          label={t("chat.theme.customizer.minHeightPx")}
          max={96}
          min={36}
          onChange={(minHeightPx) => onPatchBlock("options", { minHeightPx })}
          onClear={() => onClearBlockFields("options", ["minHeightPx"])}
          suffix="px"
          value={options.minHeightPx ?? 46}
        />
        <RangeField
          isOverridden={typeof options.minHeightVh === "number"}
          label={t("chat.theme.customizer.minHeightVh")}
          max={8}
          min={3}
          onChange={(minHeightVh) => onPatchBlock("options", { minHeightVh })}
          onClear={() => onClearBlockFields("options", ["minHeightVh"])}
          step={0.5}
          suffix="svh"
          value={options.minHeightVh ?? 5.4}
        />
        <RangeField
          isOverridden={typeof options.nameClearanceVh === "number"}
          label={t("chat.theme.customizer.nameClearanceVh")}
          max={12}
          min={2}
          onChange={(nameClearanceVh) => onPatchBlock("options", { nameClearanceVh })}
          onClear={() => onClearBlockFields("options", ["nameClearanceVh"])}
          step={0.5}
          suffix="svh"
          value={options.nameClearanceVh ?? 7}
        />
        <RangeField
          isOverridden={typeof options.textSizePx === "number"}
          label={t("chat.theme.customizer.fontSize")}
          max={64}
          min={12}
          onChange={(textSizePx) => onPatchBlock("options", { textSizePx })}
          onClear={() => onClearBlockFields("options", ["textSizePx"])}
          suffix="px"
          value={options.textSizePx ?? 16}
        />
        <RangeField
          isOverridden={typeof options.textSizeVh === "number"}
          label={t("chat.theme.customizer.textSizeVh")}
          max={4}
          min={1}
          onChange={(textSizeVh) => onPatchBlock("options", { textSizeVh })}
          onClear={() => onClearBlockFields("options", ["textSizeVh"])}
          step={0.2}
          suffix="svh"
          value={options.textSizeVh ?? 2}
        />
        <RangeField
          isOverridden={typeof options.textWeight === "number"}
          label={t("chat.theme.customizer.fontWeight")}
          max={900}
          min={300}
          onChange={(textWeight) => onPatchBlock("options", { textWeight })}
          onClear={() => onClearBlockFields("options", ["textWeight"])}
          step={100}
          value={options.textWeight ?? 600}
        />
        <ShadowPresetField
          kind="text"
          label={t("chat.theme.customizer.textShadow")}
          onChange={(textShadow) => onPatchBlock("options", { textShadow })}
          onClear={() => onClearBlockFields("options", ["textShadow"])}
          value={options.textShadow ?? ""}
        />
      </div>

      <details className="chat-theme-customizer__subdetails">
        <summary>{t("chat.theme.customizer.advancedAssetsGroup")}</summary>
        <NineSliceAssetFields
          assets={assets}
          block={options}
          onClearFields={(fields) => onClearBlockFields("options", fields)}
          onPatch={(patch) => onPatchBlock("options", patch)}
          onUploadAsset={onStageUploadAsset}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          slotPrefix="option"
        />
      </details>
    </div>
  );
}
