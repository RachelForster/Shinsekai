import { useCallback, useEffect, useRef, useState } from "react";
import type { Character } from "../../entities/config/types";
import { characterAvatarType, createEmptyCharacterAssets, getCharacterAssets } from "../../entities/character/assets";
import {
  bootstrapCharacterModelStates,
  deleteCharacterModelStates,
  importCharacterModel,
  importCharacterModelStates,
} from "../../entities/character/repository";
import type { AvatarSession } from "../../modules/character-visual";
import { modelFileUrl } from "../../entities/files/repository";
import { registeredAvatarFormats, avatarFormat, CharacterVisual } from "../../modules/character-visual";
import { avatarStateUrl } from "../../entities/character/modelStateRepository";
import { tagContents } from "../../shared/assets/assetText";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import {
  AlertDialog,
  AsyncButton,
  Button,
  EmptyState,
  FilePicker,
  ImageAssetGallery,
  PathDisplay,
  Select,
  useToast,
  type SectionBusyLease,
} from "../../shared/ui";
import { ModelStateDialog } from "./ModelStateDialog";
import { AvatarRuntimeDialog } from "./AvatarRuntimeDialog";
import { ModelStateHeaderActions } from "./ModelStateHeaderActions";
import "./ModelStateEditor.css";

type PresetDeletion = { sprite_index: number; path: string; title: string };

export function ModelStateEditor({
  beginBusy,
  character,
  onChange,
  onSaved,
}: {
  beginBusy: () => SectionBusyLease;
  character: Character;
  onChange: (character: Character) => void;
  onSaved: (character: Character) => void;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const kind = characterAvatarType(character);
  const bank = getCharacterAssets(character);
  const format = avatarFormat(kind);
  const [source, setSource] = useState("");
  const [runtimeOpen, setRuntimeOpen] = useState(false);
  const [runtimeRevision, setRuntimeRevision] = useState(0);
  const [presets, setPresets] = useState<string[]>([]);
  const [previewSequence, setPreviewSequence] = useState(0);
  const [readyKey, setReadyKey] = useState("");
  const preview = useRef<AvatarSession<unknown, unknown> | null>(null);
  const [index, setIndex] = useState(0);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [deleteSelection, setDeleteSelection] = useState<PresetDeletion[] | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<PresetDeletion[]>([]);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);
  const request = useRef(0);
  const name = character.name;
  const modelPath = bank?.model_path ?? "";
  const previewKey = modelPath ? `${kind}:${modelPath}:${runtimeRevision}` : "";
  const onPreviewReady = useCallback(
    (session: AvatarSession<unknown, unknown> | null) => {
      preview.current = session;
      setReadyKey(session ? previewKey : "");
    },
    [previewKey],
  );
  const ready = Boolean(previewKey && readyKey === previewKey && editingIndex === null);
  const requiresSessionForBootstrap = kind === "l2d";
  const sprite = bank?.sprites[index];
  const tags = tagContents(bank?.emotion_tags ?? "", bank?.sprites.length ?? 0);
  const storedPresets = bank.sprites.map((item, i) => ({
    sprite_index: i,
    path: item.path,
    title: tags[i] || item.path.split(/[\\/]/).at(-1) || "",
  }));
  const isChecked = (item: PresetDeletion) =>
    Boolean(
      deleteSelection?.some((selected) => selected.sprite_index === item.sprite_index && selected.path === item.path),
    );
  const selectedForDeletion = storedPresets.filter(isChecked);
  useEffect(() => {
    setIndex(0);
    setRuntimeOpen(false);
    setEditingIndex(null);
    setDeleteSelection(null);
    setDeleteTargets([]);
    setDeleteError("");
    setDeleting(false);
    setSource("");
    setPresets([]);
    setPreviewSequence(0);
    setError("");
    setPending(false);
    setBootstrapping(false);
    ++request.current;
    return () => {
      ++request.current;
    };
  }, [name, kind, modelPath]);
  const importModel = async () => {
    const sequence = ++request.current;
    setPending(true);
    setError("");
    const lease = beginBusy();
    try {
      // A save that is still running holds the former model, and must not arrive after this.
      await lease.settled;
      const result = await importCharacterModel({ name, avatar_type: kind, source_path: source });
      if (request.current === sequence) onSaved(result);
    } catch (failure) {
      if (request.current === sequence) setError(formatPlatformError(failure, t));
    } finally {
      lease.release();
      if (request.current === sequence) setPending(false);
    }
  };
  const importStates = async () => {
    if (!ready || !preview.current) return;
    const state = preview.current.readState();
    const sequence = ++request.current;
    setPending(true);
    setError("");
    const lease = beginBusy();
    try {
      await lease.settled;
      const result = await importCharacterModelStates({
        name,
        avatar_type: kind,
        model_path: modelPath,
        source_paths: presets,
        state,
      });
      if (request.current === sequence) {
        setIndex(bank?.sprites.length ?? 0);
        setPresets([]);
        onSaved(result);
      }
    } catch (failure) {
      if (request.current === sequence) setError(formatPlatformError(failure, t));
    } finally {
      lease.release();
      if (request.current === sequence) setPending(false);
    }
  };
  const bootstrapStates = async () => {
    if (!modelPath || !name || (requiresSessionForBootstrap && !ready)) return;
    const beforeCount = bank?.sprites.length ?? 0;
    const suggested = ready ? (preview.current?.suggestDefaultStates?.() ?? []) : [];
    const fallback_states = suggested.length
      ? suggested.map((item) => ({ state: item.state, tag_key: item.tagKey }))
      : undefined;
    const sequence = ++request.current;
    setPending(true);
    setBootstrapping(true);
    setError("");
    const lease = beginBusy();
    try {
      await lease.settled;
      const result = await bootstrapCharacterModelStates({
        name,
        avatar_type: kind,
        model_path: modelPath,
        ...(fallback_states ? { fallback_states } : {}),
      });
      if (request.current === sequence) {
        const afterCount = getCharacterAssets(result, kind).sprites.length;
        if (afterCount === 0) {
          setError(t("character.avatar.noDefaultPresetsFound"));
          return;
        }
        if (!beforeCount && afterCount > 0) setIndex(0);
        onSaved(result);
        const count = afterCount - beforeCount;
        showToast({
          kind: "success",
          title:
            count > 0
              ? t("character.avatar.defaultPresetsAdded", { count })
              : t("character.avatar.defaultPresetsComplete"),
        });
      }
    } catch (failure) {
      if (request.current === sequence) setError(formatPlatformError(failure, t));
    } finally {
      lease.release();
      if (request.current === sequence) {
        setPending(false);
        setBootstrapping(false);
      }
    }
  };
  const deleteStates = async () => {
    if (!deleteTargets.length || deleting) return;
    const sequence = ++request.current;
    setDeleting(true);
    setDeleteError("");
    try {
      const result = await deleteCharacterModelStates({
        name,
        avatar_type: kind,
        model_path: modelPath,
        states: deleteTargets.map(({ sprite_index, path }) => ({ sprite_index, path })),
      });
      if (request.current !== sequence) return;
      const remaining = getCharacterAssets(result, kind).sprites;
      const removedBefore = deleteTargets.filter((item) => item.sprite_index < index).length;
      setIndex(Math.max(0, Math.min(index - removedBefore, remaining.length - 1)));
      setPreviewSequence(0);
      setEditingIndex(null);
      setDeleteSelection(null);
      setDeleteTargets([]);
      setError("");
      onSaved(result);
    } catch (failure) {
      if (request.current === sequence) setDeleteError(formatPlatformError(failure, t));
    } finally {
      if (request.current === sequence) setDeleting(false);
    }
  };
  return (
    <section className="section page-section-anchor" id="character-model">
      <div className="section__header">
        <h2 className="section__title">{t("character.avatar.title")}</h2>
        {kind !== "static" && format && (
          <ModelStateHeaderActions
            bootstrapDisabled={pending || deleting || !modelPath || !name || (requiresSessionForBootstrap && !ready)}
            bootstrapping={bootstrapping}
            newStateDisabled={pending || !modelPath}
            onBootstrap={() => void bootstrapStates()}
            onNewState={() => setEditingIndex(-1)}
          />
        )}
      </div>
      <div className="asset-editor">
        <label className="field-row field-row--stack">
          <span className="field-row__label">{t("character.avatar.format")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("character.avatar.format")}
              value={kind}
              disabled={pending}
              onChange={(event) => {
                const avatar_type = event.target.value;
                onChange({
                  ...character,
                  avatar_type,
                  avatars: {
                    ...character.avatars,
                    ...(avatar_type !== "static" && !character.avatars[avatar_type]
                      ? { [avatar_type]: createEmptyCharacterAssets() }
                      : {}),
                  },
                });
              }}
            >
              <option value="static">{t("character.avatar.static")}</option>
              {registeredAvatarFormats().map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
              {kind !== "static" && !format && (
                <option value={kind} disabled>
                  {t("character.avatar.unavailable", { format: kind })}
                </option>
              )}
            </Select>
          </span>
        </label>
        {kind !== "static" && format && (
          <>
            <p className="field-row__hint">{t("character.avatar.importHint")}</p>
            {format.runtime && (
              <Button disabled={pending} onClick={() => setRuntimeOpen(true)}>
                {t("character.sdk.setup")}
              </Button>
            )}
            <label className="field-row field-row--stack">
              <span className="field-row__label">{t("character.avatar.modelEntry")}</span>
              <span className="field-row__control">
                <FilePicker
                  aria-label={t("character.avatar.modelEntry")}
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  onPathChange={setSource}
                  acceptedExtensions={format.modelExtensions}
                  disabled={pending}
                  pickLabel={t("common.chooseFile")}
                  pickerTitle={t("character.avatar.modelEntry")}
                />
              </span>
            </label>
            <AsyncButton loading={pending} disabled={pending || !source || !name} onClick={() => void importModel()}>
              {t("character.avatar.importModel")}
            </AsyncButton>
            {modelPath && !!format.stateExtensions?.length && (
              <>
                <label className="field-row field-row--stack">
                  <span className="field-row__label">{t("character.avatar.presetFiles")}</span>
                  <span className="field-row__control">
                    <FilePicker
                      aria-label={t("character.avatar.presetFiles")}
                      pickLabel={t("character.avatar.presetFiles")}
                      multiple
                      value={presets.join("; ")}
                      onPathsChange={setPresets}
                      acceptedExtensions={format.stateExtensions}
                      disabled={pending}
                      pickerTitle={t("character.avatar.presetFiles")}
                    />
                  </span>
                </label>
                <p className="field-row__hint">
                  {t(format.presetImportHintKey ?? "character.avatar.presetImportHint")}
                </p>
                <AsyncButton
                  loading={pending}
                  disabled={pending || !ready || !presets.length || presets.length > 100}
                  onClick={() => void importStates()}
                >
                  {t("character.avatar.importPresets")}
                </AsyncButton>
              </>
            )}
            {modelPath && (
              <div className="asset-gallery-layout asset-gallery-layout--character">
                {deleteSelection && storedPresets.length ? (
                  <fieldset className="model-state-editor__delete-list" disabled={pending || deleting}>
                    <legend>{t("character.avatar.selectPresetsToDelete")}</legend>
                    {storedPresets.map((item) => (
                      <label key={item.sprite_index}>
                        <input
                          type="checkbox"
                          checked={isChecked(item)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setDeleteSelection(
                              (current) =>
                                current &&
                                (checked
                                  ? [...current, item]
                                  : current.filter((selected) => selected.sprite_index !== item.sprite_index)),
                            );
                          }}
                        />
                        {item.sprite_index + 1}. {item.title}
                      </label>
                    ))}
                    <div className="model-state-editor__delete-actions">
                      <Button onClick={() => setDeleteSelection(null)}>{t("common.cancel")}</Button>
                      <Button
                        disabled={!selectedForDeletion.length}
                        onClick={() => setDeleteTargets(selectedForDeletion)}
                        variant="danger"
                      >
                        {t("character.avatar.deleteSelectedPresets")}
                      </Button>
                    </div>
                  </fieldset>
                ) : storedPresets.length ? (
                  <div className="model-state-editor__gallery">
                    <ImageAssetGallery
                      selectedIndex={index}
                      onSelect={(next) => {
                        setIndex(next);
                        setPreviewSequence(0);
                      }}
                      items={storedPresets.map((item) => ({
                        id: item.path,
                        title: item.title,
                        meta: t("character.avatar.state"),
                        badge: format.label,
                      }))}
                    />
                    <Button disabled={pending || deleting} onClick={() => setDeleteSelection([])}>
                      {t("character.avatar.deleteSelectedPresets")}
                    </Button>
                  </div>
                ) : (
                  <EmptyState title={t("character.avatar.emptyStates")} />
                )}
                <aside className="asset-inspector">
                  {editingIndex === null && (
                    <CharacterVisual
                      key={runtimeRevision}
                      className="model-state-editor__preview"
                      asset={{
                        id: modelPath,
                        label: t("character.avatar.preview"),
                        avatarType: kind,
                        modelUrl: modelFileUrl(modelPath),
                        url: sprite ? avatarStateUrl(modelPath, sprite.path) : "",
                      }}
                      mode={previewSequence ? "play" : "restore"}
                      stateSequence={previewSequence}
                      restartMotion={Boolean(previewSequence)}
                      onReady={onPreviewReady}
                      hitbox={false}
                      onImageError={() => {}}
                      onMouseDown={() => {}}
                    />
                  )}
                  <label className="field-row field-row--stack">
                    <span className="field-row__label">{t("character.sprite.tag")}</span>
                    <span className="field-row__control">{tags[index] || "—"}</span>
                  </label>
                  <label className="field-row field-row--stack">
                    <span className="field-row__label">{t("character.sprite.path")}</span>
                    <span className="field-row__control">
                      <PathDisplay className="path-display--input" path={sprite?.path || modelPath} />
                    </span>
                  </label>
                  <Button disabled={pending || !sprite} onClick={() => setEditingIndex(index)}>
                    {t("character.avatar.editState")}
                  </Button>
                  {format.capabilities.motion && (
                    <Button
                      disabled={pending || !ready || !sprite}
                      onClick={() => setPreviewSequence((value) => value + 1)}
                    >
                      {t("character.avatar.playPreset")}
                    </Button>
                  )}
                  {sprite && (
                    <Button
                      disabled={pending || deleting}
                      onClick={() => setDeleteTargets([storedPresets[index]])}
                      variant="danger"
                    >
                      {t("character.avatar.deleteCurrentPreset")}
                    </Button>
                  )}
                </aside>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {editingIndex !== null && format && bank && (
        <ModelStateDialog
          key={`${name}:${kind}:${modelPath}`}
          character={character}
          index={editingIndex}
          onClose={() => setEditingIndex(null)}
          onDelete={storedPresets[editingIndex] ? () => setDeleteTargets([storedPresets[editingIndex]]) : undefined}
          onSaved={(result) => {
            setIndex(editingIndex < 0 ? bank.sprites.length : editingIndex);
            setEditingIndex(null);
            onSaved(result);
          }}
        />
      )}
      <AlertDialog
        open={Boolean(deleteTargets.length)}
        pending={deleting}
        title={t("character.avatar.deletePresetsTitle")}
        body={
          deleteError ||
          (deleteTargets.length === 1
            ? t("character.avatar.deletePresetConfirm", { name: deleteTargets[0].title })
            : t("character.avatar.deletePresetsConfirm", { count: deleteTargets.length }))
        }
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("common.delete")}
        onCancel={() => {
          setDeleteError("");
          setDeleteTargets([]);
        }}
        onConfirm={() => void deleteStates()}
        trapFocus
      />
      {runtimeOpen && format?.runtime && (
        <AvatarRuntimeDialog
          format={format}
          onClose={() => setRuntimeOpen(false)}
          onInstalled={() => setRuntimeRevision((value) => value + 1)}
        />
      )}
    </section>
  );
}
