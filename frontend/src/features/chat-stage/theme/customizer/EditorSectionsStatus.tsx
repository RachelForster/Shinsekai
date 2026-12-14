import { useI18n } from "../../../../shared/i18n";
import type { EditorSectionContextProps } from "./EditorSectionsGeneral";
import {
  ColorAlphaField,
  RadiusPresetField,
  RangeField,
  ShadowPresetField,
  SurfaceBackgroundField,
} from "./SurfaceFields";

type MessageKey = Parameters<ReturnType<typeof useI18n>["t"]>[0];

const STATUS_ACCENTS: readonly { field: string; fallback: string; labelKey: MessageKey }[] = [
  { field: "accentColor", fallback: "#d4788e", labelKey: "chat.theme.customizer.statusAccentColor" },
  { field: "voiceColor", fallback: "#f48fb1", labelKey: "chat.theme.customizer.statusVoiceColor" },
  { field: "mediaColor", fallback: "#a78bfa", labelKey: "chat.theme.customizer.statusMediaColor" },
  { field: "toolColor", fallback: "#60a5fa", labelKey: "chat.theme.customizer.statusToolColor" },
  { field: "systemColor", fallback: "#e8c97a", labelKey: "chat.theme.customizer.statusSystemColor" },
  { field: "errorColor", fallback: "#fb7185", labelKey: "chat.theme.customizer.statusErrorColor" },
];

/** Top-right connection pill: transport label, connection state and its buttons. */
export function TopToolsSection({ draft, onClearBlockFields, onPatchBlock }: EditorSectionContextProps) {
  const { t } = useI18n();
  const topTools = draft.tokens.topTools ?? {};
  const patch = (value: Record<string, unknown>) => onPatchBlock("topTools", value);
  const clear = (fields: string[]) => onClearBlockFields("topTools", fields);

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => patch({ background })}
          onClear={() => clear(["background"])}
          value={topTools.background ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.topToolsStateColor")}
          onChange={(color) => patch({ color })}
          onClear={() => clear(["color"])}
          value={topTools.color ?? ""}
        />
        <ColorAlphaField
          fallback="#b8aea6"
          label={t("chat.theme.customizer.topToolsLabelColor")}
          onChange={(labelColor) => patch({ labelColor })}
          onClear={() => clear(["labelColor"])}
          value={topTools.labelColor ?? ""}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => patch({ borderColor })}
          onClear={() => clear(["borderColor"])}
          value={topTools.borderColor ?? ""}
        />
        <ColorAlphaField
          fallback="#ffffff"
          label={t("chat.theme.customizer.topToolsButtonBackground")}
          onChange={(buttonBackground) => patch({ buttonBackground })}
          onClear={() => clear(["buttonBackground"])}
          value={topTools.buttonBackground ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.topToolsButtonColor")}
          onChange={(buttonColor) => patch({ buttonColor })}
          onClear={() => clear(["buttonColor"])}
          value={topTools.buttonColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => patch({ borderRadius })}
          onClear={() => clear(["borderRadius"])}
          placeholder="999px"
          value={topTools.borderRadius ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => patch({ boxShadow })}
          onClear={() => clear(["boxShadow"])}
          value={topTools.boxShadow ?? ""}
        />
        <RangeField
          isOverridden={typeof topTools.backdropBlurPx === "number"}
          label={t("chat.theme.customizer.backdropBlur")}
          max={32}
          min={0}
          onChange={(backdropBlurPx) => patch({ backdropBlurPx })}
          onClear={() => clear(["backdropBlurPx"])}
          suffix="px"
          value={topTools.backdropBlurPx ?? 22}
        />
      </div>
    </div>
  );
}

/** Status pills: reply, voice / audio, media and tool progress, plus notices and errors. */
export function StatusSection({ draft, onClearBlockFields, onPatchBlock }: EditorSectionContextProps) {
  const { t } = useI18n();
  const status = (draft.tokens.status ?? {}) as Record<string, string | number | undefined>;
  const patch = (value: Record<string, unknown>) => onPatchBlock("status", value);
  const clear = (fields: string[]) => onClearBlockFields("status", fields);
  const text = (field: string) => (typeof status[field] === "string" ? (status[field] as string) : "");

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => patch({ background })}
          onClear={() => clear(["background"])}
          value={text("background")}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => patch({ color })}
          onClear={() => clear(["color"])}
          value={text("color")}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => patch({ borderColor })}
          onClear={() => clear(["borderColor"])}
          value={text("borderColor")}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => patch({ borderRadius })}
          onClear={() => clear(["borderRadius"])}
          placeholder="14px 4px 14px 14px"
          value={text("borderRadius")}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => patch({ boxShadow })}
          onClear={() => clear(["boxShadow"])}
          value={text("boxShadow")}
        />
        <RangeField
          isOverridden={typeof status.textSizePx === "number"}
          label={t("chat.theme.customizer.fontSize")}
          max={20}
          min={11}
          onChange={(textSizePx) => patch({ textSizePx })}
          onClear={() => clear(["textSizePx"])}
          suffix="px"
          value={typeof status.textSizePx === "number" ? status.textSizePx : 13}
        />
      </div>
      <div className="chat-theme-customizer__field-grid">
        {STATUS_ACCENTS.map(({ fallback, field, labelKey }) => (
          <ColorAlphaField
            fallback={fallback}
            key={field}
            label={t(labelKey)}
            onChange={(value) => patch({ [field]: value })}
            onClear={() => clear([field])}
            value={text(field)}
          />
        ))}
      </div>
    </div>
  );
}

/** Popovers, dialogs and phone pages opened from the stage. */
export function PanelSection({ draft, onClearBlockFields, onPatchBlock }: EditorSectionContextProps) {
  const { t } = useI18n();
  const panel = draft.tokens.panel ?? {};
  const patch = (value: Record<string, unknown>) => onPatchBlock("panel", value);
  const clear = (fields: string[]) => onClearBlockFields("panel", fields);

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <SurfaceBackgroundField
          label={t("chat.theme.customizer.background")}
          onChange={(background) => patch({ background })}
          onClear={() => clear(["background"])}
          value={panel.background ?? ""}
        />
        <ColorAlphaField
          fallback="#f7f1f0"
          label={t("chat.theme.customizer.textColor")}
          onChange={(color) => patch({ color })}
          onClear={() => clear(["color"])}
          value={panel.color ?? ""}
        />
        <ColorAlphaField
          fallback="#8a96ab"
          label={t("chat.theme.customizer.borderColor")}
          onChange={(borderColor) => patch({ borderColor })}
          onClear={() => clear(["borderColor"])}
          value={panel.borderColor ?? ""}
        />
        <RadiusPresetField
          label={t("chat.theme.customizer.borderRadius")}
          onChange={(borderRadius) => patch({ borderRadius })}
          onClear={() => clear(["borderRadius"])}
          placeholder="14px"
          value={panel.borderRadius ?? ""}
        />
        <ShadowPresetField
          kind="box"
          label={t("chat.theme.customizer.boxShadow")}
          onChange={(boxShadow) => patch({ boxShadow })}
          onClear={() => clear(["boxShadow"])}
          value={panel.boxShadow ?? ""}
        />
      </div>
    </div>
  );
}
