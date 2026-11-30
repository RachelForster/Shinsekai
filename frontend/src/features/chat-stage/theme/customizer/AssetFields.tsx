import { FileAudio, Image as ImageIcon, Trash2, Type, Upload } from "lucide-react";
import { useRef } from "react";

import { useI18n } from "../../../../shared/i18n";
import type {
  ChatThemeAssetEntry,
  ChatThemeAssetKind,
  FrameVisualBlock,
  NineSlice,
} from "../../../../shared/theme/chatTheme";
import { Button, NumberInput, Select, Switch } from "../../../../shared/ui";
import { RangeField } from "./SurfaceFields";

export interface PendingThemeAsset {
  blobUrl: string;
  file: File;
  kind: ChatThemeAssetKind;
  relPath: string;
}

const KIND_ACCEPT: Readonly<Record<ChatThemeAssetKind, string>> = {
  audio: ".wav,.mp3,.ogg,audio/*",
  font: ".woff2,.woff,.ttf,.otf",
  image: ".png,.jpg,.jpeg,.webp,.gif,.svg,image/*",
};

export function AssetSlotField({
  assets,
  kind,
  label,
  onClear,
  onSelectPath,
  onUploadFile,
  pendingAssets,
  resolveAssetUrl,
  value = "",
}: {
  assets: ChatThemeAssetEntry[];
  kind: ChatThemeAssetKind;
  label: string;
  onClear: () => void;
  onSelectPath: (relPath: string) => void;
  onUploadFile: (file: File) => void;
  pendingAssets: ReadonlyMap<string, PendingThemeAsset>;
  resolveAssetUrl: (relPath: string) => string;
  value?: string;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const matchingAssets = assets.filter((item) => item.kind === kind);
  const trimmed = value.trim();
  const isStaged = Boolean(trimmed && pendingAssets.has(trimmed));
  const resolvedUrl = trimmed ? resolveAssetUrl(trimmed) : "";

  const knownPaths = new Set(matchingAssets.map((item) => item.path));
  for (const [relPath, entry] of pendingAssets.entries()) {
    if (entry.kind === kind) {
      knownPaths.add(relPath);
    }
  }
  if (trimmed) {
    knownPaths.add(trimmed);
  }
  const selectOptions = Array.from(knownPaths).sort((left, right) => left.localeCompare(right));

  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--full chat-theme-customizer__asset-slot">
      <div className="chat-theme-customizer__field-head">
        <span>{label}</span>
        {isStaged ? (
          <span className="chat-theme-customizer__staged-badge">{t("chat.theme.customizer.assetStagedBadge")}</span>
        ) : null}
      </div>

      <input
        accept={KIND_ACCEPT[kind]}
        className="chat-theme-customizer__file-hidden"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (picked) {
            onUploadFile(picked);
          }
          event.target.value = "";
        }}
        ref={inputRef}
        type="file"
      />

      <div className="chat-theme-customizer__asset-body">
        <div className="chat-theme-customizer__asset-preview">
          {kind === "image" && resolvedUrl ? (
            <img alt="" src={resolvedUrl} />
          ) : kind === "audio" ? (
            <FileAudio aria-hidden size={18} />
          ) : kind === "font" ? (
            <Type aria-hidden size={18} />
          ) : (
            <ImageIcon aria-hidden size={18} />
          )}
        </div>

        <div className="chat-theme-customizer__asset-controls">
          <div className="chat-theme-customizer__asset-path">{trimmed || t("chat.theme.customizer.assetEmpty")}</div>
          <div className="chat-theme-customizer__asset-actions">
            <Button
              className="chat-theme-customizer__compact-btn"
              icon={<Upload aria-hidden className="button__icon" />}
              onClick={() => inputRef.current?.click()}
            >
              {t("chat.theme.customizer.assetUpload")}
            </Button>
            <Select
              aria-label={`${label} ${t("chat.theme.customizer.assetPickExisting")}`}
              onChange={(event) => {
                if (event.target.value) {
                  onSelectPath(event.target.value);
                } else {
                  onClear();
                }
              }}
              value={trimmed}
            >
              <option value="">{t("chat.theme.customizer.assetPickExisting")}</option>
              {selectOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
            {trimmed ? (
              <Button
                className="chat-theme-customizer__compact-btn"
                icon={<Trash2 aria-hidden className="button__icon" />}
                onClick={onClear}
                variant="ghost"
              >
                {t("chat.theme.customizer.assetClear")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function normalizeFourSides(slice: NineSlice | undefined, fallback = 32): [number, number, number, number] {
  if (Array.isArray(slice) && slice.length === 4) {
    return [slice[0], slice[1], slice[2], slice[3]];
  }
  const single = typeof slice === "number" && Number.isFinite(slice) ? slice : fallback;
  return [single, single, single, single];
}

function NineSliceControl({
  label,
  onChange,
  onClear,
  value,
}: {
  label: string;
  onChange: (value: NineSlice) => void;
  onClear: () => void;
  value?: NineSlice;
}) {
  const { t } = useI18n();
  const isFourSide = Array.isArray(value);
  const sides = normalizeFourSides(value);
  const single = sides[0];
  const sideLabels = [
    t("chat.theme.customizer.sliceTop"),
    t("chat.theme.customizer.sliceRight"),
    t("chat.theme.customizer.sliceBottom"),
    t("chat.theme.customizer.sliceLeft"),
  ] as const;

  return (
    <div className="chat-theme-customizer__field chat-theme-customizer__field--full">
      <div className="chat-theme-customizer__field-head">
        <span>{label}</span>
        <Switch
          checked={isFourSide}
          onChange={(event) => {
            if (event.target.checked) {
              onChange([...sides] as NineSlice);
            } else {
              onChange(single);
            }
          }}
        >
          {t("chat.theme.customizer.sliceFourSides")}
        </Switch>
      </div>
      {isFourSide ? (
        <div className="chat-theme-customizer__slice-grid">
          {sides.map((sideValue, idx) => (
            <label className="chat-theme-customizer__slice-item" key={sideLabels[idx]}>
              <span>{sideLabels[idx]}</span>
              <NumberInput
                max={200}
                min={1}
                onChange={(event) => {
                  const next = [...sides] as [number, number, number, number];
                  const num = Math.max(1, Math.min(200, Number(event.target.value) || 1));
                  next[idx] = num;
                  onChange(next);
                }}
                value={sideValue}
              />
            </label>
          ))}
        </div>
      ) : (
        <RangeField
          isOverridden={value !== undefined}
          label={`${label} (px)`}
          max={200}
          min={1}
          onChange={(next) => onChange(next)}
          onClear={onClear}
          suffix="px"
          value={single}
        />
      )}
    </div>
  );
}

export function NineSliceAssetFields({
  assets,
  block,
  onClearFields,
  onPatch,
  onUploadAsset,
  pendingAssets,
  resolveAssetUrl,
  slotPrefix,
}: {
  assets: ChatThemeAssetEntry[];
  block: FrameVisualBlock;
  onClearFields: (fields: string[]) => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onUploadAsset: (file: File, targetPath?: string) => Promise<string | null> | string | null;
  pendingAssets: ReadonlyMap<string, PendingThemeAsset>;
  resolveAssetUrl: (relPath: string) => string;
  slotPrefix: string;
}) {
  const { t } = useI18n();

  const handleUploadFor = (field: "backgroundImage" | "frameImage") => async (file: File) => {
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".png";
    const suggested = `assets/${slotPrefix}-${field === "backgroundImage" ? "bg" : "frame"}${ext.toLowerCase()}`;
    const relPath = await onUploadAsset(file, suggested);
    if (relPath) {
      onPatch({ [field]: relPath });
    }
  };

  return (
    <div className="chat-theme-customizer__field-grid">
      <AssetSlotField
        assets={assets}
        kind="image"
        label={t("chat.theme.customizer.backgroundImage")}
        onClear={() => onClearFields(["backgroundImage", "backgroundSlice"])}
        onSelectPath={(relPath) => onPatch({ backgroundImage: relPath })}
        onUploadFile={(file) => void handleUploadFor("backgroundImage")(file)}
        pendingAssets={pendingAssets}
        resolveAssetUrl={resolveAssetUrl}
        value={block.backgroundImage}
      />
      {block.backgroundImage ? (
        <NineSliceControl
          label={t("chat.theme.customizer.sliceValue")}
          onChange={(backgroundSlice) => onPatch({ backgroundSlice })}
          onClear={() => onClearFields(["backgroundSlice"])}
          value={block.backgroundSlice}
        />
      ) : null}

      <AssetSlotField
        assets={assets}
        kind="image"
        label={t("chat.theme.customizer.frameImage")}
        onClear={() => onClearFields(["frameImage", "frameSlice"])}
        onSelectPath={(relPath) => onPatch({ frameImage: relPath })}
        onUploadFile={(file) => void handleUploadFor("frameImage")(file)}
        pendingAssets={pendingAssets}
        resolveAssetUrl={resolveAssetUrl}
        value={block.frameImage}
      />
      {block.frameImage ? (
        <NineSliceControl
          label={t("chat.theme.customizer.frameSliceValue")}
          onChange={(frameSlice) => onPatch({ frameSlice })}
          onClear={() => onClearFields(["frameSlice"])}
          value={block.frameSlice}
        />
      ) : null}

      {block.backgroundImage || block.frameImage ? (
        <>
          <RangeField
            isOverridden={typeof block.frameWidthPx === "number"}
            label={t("chat.theme.customizer.frameWidthPx")}
            max={96}
            min={0}
            onChange={(frameWidthPx) => onPatch({ frameWidthPx })}
            onClear={() => onClearFields(["frameWidthPx"])}
            suffix="px"
            value={block.frameWidthPx ?? 32}
          />
          <RangeField
            isOverridden={typeof block.frameOutsetPx === "number"}
            label={t("chat.theme.customizer.frameOutsetPx")}
            max={96}
            min={0}
            onChange={(frameOutsetPx) => onPatch({ frameOutsetPx })}
            onClear={() => onClearFields(["frameOutsetPx"])}
            suffix="px"
            value={block.frameOutsetPx ?? 0}
          />
        </>
      ) : null}
    </div>
  );
}
