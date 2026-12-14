import { Plus, Sparkles, Trash2 } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import {
  chatThemeDisplayName,
  type ChatThemeAssetEntry,
  type ChatThemeFontFace,
  type ChatThemeManifest,
  type ChatThemeTokens,
} from "../../../../shared/theme/chatTheme";
import { Button, TextArea, TextInput, useToast } from "../../../../shared/ui";
import { AssetSlotField, type PendingThemeAsset } from "./AssetFields";
import { ColorAlphaField, FontFamilyField, RangeField } from "./SurfaceFields";
import { generateThemePreviewSvgFile } from "./previewViewportStyle";

export type EditableThemeBlock =
  | "dialog"
  | "input"
  | "name"
  | "options"
  | "send"
  | "toolbar"
  | "topTools"
  | "status"
  | "panel";

export interface EditorSectionContextProps {
  assets: ChatThemeAssetEntry[];
  draft: ChatThemeManifest;
  onClearBlockFields: (block: EditableThemeBlock, fields: string[]) => void;
  onClearGlobalFields: (fields: string[]) => void;
  onClearTypewriterFields: (fields: string[]) => void;
  onPatchBlock: (block: EditableThemeBlock, patch: Record<string, unknown>) => void;
  onPatchFonts: (fonts: ChatThemeFontFace[]) => void;
  onPatchGlobal: (patch: NonNullable<ChatThemeTokens["global"]>) => void;
  onPatchManifest: (patch: Partial<ChatThemeManifest>) => void;
  onPatchTypewriter: (patch: NonNullable<ChatThemeTokens["typewriter"]>) => void;
  onStageUploadAsset: (file: File, targetPath?: string) => Promise<string | null> | string | null;
  pendingAssets: ReadonlyMap<string, PendingThemeAsset>;
  resolveAssetUrl: (relPath: string) => string;
}

export function MetadataSection({
  assets,
  draft,
  onPatchManifest,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { language, t } = useI18n();
  const { showToast } = useToast();

  const patchLocaleName = (localeKey: string, value: string) => {
    onPatchManifest({ name: { ...draft.name, [localeKey]: value } });
  };

  const patchLocaleDescription = (value: string) => {
    const nextDesc = { ...(draft.description ?? {}) };
    if (value.trim()) {
      nextDesc[language] = value;
    } else {
      delete nextDesc[language];
    }
    onPatchManifest({ description: Object.keys(nextDesc).length ? nextDesc : undefined });
  };

  const handleGenerateThumbnail = async () => {
    const label = chatThemeDisplayName(draft, language);
    const svgFile = generateThemePreviewSvgFile(draft, label);
    const relPath = await onStageUploadAsset(svgFile, "preview.svg");
    if (relPath) {
      onPatchManifest({ preview: relPath });
      showToast({
        kind: "info",
        message: t("chat.theme.customizer.thumbGenerated"),
        title: t("chat.theme.customizer.generateThumb"),
      });
    }
  };

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.displayNameZh")}</span>
          <TextInput
            onChange={(event) => patchLocaleName("zh_CN", event.target.value)}
            value={draft.name.zh_CN ?? ""}
          />
        </label>
        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.displayNameEn")}</span>
          <TextInput onChange={(event) => patchLocaleName("en", event.target.value)} value={draft.name.en ?? ""} />
        </label>
        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.displayNameJa")}</span>
          <TextInput onChange={(event) => patchLocaleName("ja", event.target.value)} value={draft.name.ja ?? ""} />
        </label>
        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.author")}</span>
          <TextInput onChange={(event) => onPatchManifest({ author: event.target.value })} value={draft.author ?? ""} />
        </label>
        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.version")}</span>
          <TextInput
            onChange={(event) => onPatchManifest({ version: event.target.value })}
            value={draft.version ?? ""}
          />
        </label>
        <label className="chat-theme-customizer__field chat-theme-customizer__field--full">
          <span>{t("chat.theme.customizer.themeDescLabel", { lang: language })}</span>
          <TextArea
            onChange={(event) => patchLocaleDescription(event.target.value)}
            rows={2}
            value={draft.description?.[language] ?? ""}
          />
        </label>
      </div>

      <div className="chat-theme-customizer__field-grid">
        <AssetSlotField
          assets={assets}
          kind="image"
          label={t("chat.theme.customizer.previewThumb")}
          onClear={() => onPatchManifest({ preview: undefined })}
          onSelectPath={(preview) => onPatchManifest({ preview })}
          onUploadFile={(file) => {
            const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".png";
            void Promise.resolve(onStageUploadAsset(file, `preview${ext.toLowerCase()}`)).then((relPath) => {
              if (relPath) {
                onPatchManifest({ preview: relPath });
              }
            });
          }}
          pendingAssets={pendingAssets}
          resolveAssetUrl={resolveAssetUrl}
          value={draft.preview ?? ""}
        />
        <div className="chat-theme-customizer__field chat-theme-customizer__field--full">
          <Button
            icon={<Sparkles aria-hidden className="button__icon" />}
            onClick={() => void handleGenerateThumbnail()}
          >
            {t("chat.theme.customizer.generateThumb")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function GlobalSection({
  assets,
  draft,
  onClearGlobalFields,
  onPatchFonts,
  onPatchGlobal,
  onStageUploadAsset,
  pendingAssets,
  resolveAssetUrl,
}: EditorSectionContextProps) {
  const { t } = useI18n();
  const global = draft.tokens.global ?? {};
  const fonts = draft.tokens.fonts ?? [];
  const customFamilies = fonts.map((font) => font.family.trim()).filter(Boolean);

  const updateFontRow = (index: number, patch: Partial<ChatThemeFontFace>) => {
    const next = fonts.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
    onPatchFonts(next);
  };

  return (
    <div className="chat-theme-customizer__section-stack">
      <div className="chat-theme-customizer__field-grid">
        <ColorAlphaField
          allowAlpha={false}
          fallback="#d4788e"
          label={t("chat.theme.customizer.themeColor")}
          onChange={(themeColor) => onPatchGlobal({ themeColor })}
          onClear={() => onClearGlobalFields(["themeColor"])}
          value={global.themeColor ?? ""}
        />
        <RangeField
          isOverridden={typeof global.scrimOpacity === "number"}
          label={t("chat.theme.customizer.scrimOpacity")}
          max={1}
          min={0}
          onChange={(scrimOpacity) => onPatchGlobal({ scrimOpacity })}
          onClear={() => onClearGlobalFields(["scrimOpacity"])}
          step={0.05}
          value={global.scrimOpacity ?? 1}
        />
        <FontFamilyField
          customFamilies={customFamilies}
          label={t("chat.theme.customizer.fontFamily")}
          onChange={(fontFamily) => onPatchGlobal({ fontFamily })}
          onClear={() => onClearGlobalFields(["fontFamily"])}
          value={global.fontFamily ?? ""}
        />
      </div>

      <div className="chat-theme-customizer__card-block">
        <div className="chat-theme-customizer__card-header">
          <strong>{t("chat.theme.customizer.fontsTitle")}</strong>
          <Button
            className="chat-theme-customizer__compact-btn"
            icon={<Plus aria-hidden className="button__icon" />}
            onClick={() => onPatchFonts([...fonts, { family: `ThemeFont${fonts.length + 1}`, src: "" }])}
          >
            {t("chat.theme.customizer.fontAdd")}
          </Button>
        </div>

        {!fonts.length ? (
          <p className="chat-theme-customizer__muted-copy">{t("chat.theme.customizer.fontsEmpty")}</p>
        ) : (
          <div className="chat-theme-customizer__font-list">
            {fonts.map((font, index) => (
              <div className="chat-theme-customizer__font-item" key={`${index}-${font.family}`}>
                <div className="chat-theme-customizer__field-grid">
                  <label className="chat-theme-customizer__field">
                    <span>{t("chat.theme.customizer.fontName")}</span>
                    <TextInput
                      onChange={(event) => updateFontRow(index, { family: event.target.value })}
                      value={font.family}
                    />
                  </label>
                  <label className="chat-theme-customizer__field">
                    <span>{t("chat.theme.customizer.fontWeightOpt")}</span>
                    <TextInput
                      onChange={(event) => updateFontRow(index, { weight: event.target.value || undefined })}
                      placeholder="400 / 100 900"
                      value={font.weight ?? ""}
                    />
                  </label>
                  <label className="chat-theme-customizer__field">
                    <span>{t("chat.theme.customizer.fontStyleOpt")}</span>
                    <TextInput
                      onChange={(event) => updateFontRow(index, { style: event.target.value || undefined })}
                      placeholder="normal / italic"
                      value={font.style ?? ""}
                    />
                  </label>
                  <div className="chat-theme-customizer__field chat-theme-customizer__font-remove">
                    <Button
                      className="chat-theme-customizer__compact-btn"
                      icon={<Trash2 aria-hidden className="button__icon" />}
                      onClick={() => onPatchFonts(fonts.filter((_, idx) => idx !== index))}
                      variant="ghost"
                    >
                      {t("chat.theme.customizer.fontRemove")}
                    </Button>
                  </div>
                  <AssetSlotField
                    assets={assets}
                    kind="font"
                    label={t("chat.theme.customizer.fontFile")}
                    onClear={() => updateFontRow(index, { src: "" })}
                    onSelectPath={(src) => updateFontRow(index, { src })}
                    onUploadFile={(file) => {
                      void Promise.resolve(onStageUploadAsset(file, `assets/${file.name}`)).then((relPath) => {
                        if (relPath) {
                          updateFontRow(index, { src: relPath });
                        }
                      });
                    }}
                    pendingAssets={pendingAssets}
                    resolveAssetUrl={resolveAssetUrl}
                    value={font.src}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
