import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { configQueryKey } from "../../entities/config/repository";
import { Sparkles } from "lucide-react";
import { VOICE_DESIGN_PROVIDERS } from "../../shared/config/providerSpecs";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError, platformErrorCode } from "../../shared/platform/errors";
import type {
  DesignSample,
  VoiceDesignOptions,
  VoiceDesignPlatform,
} from "../../shared/platform/slices/characterVoiceTypes";
import {
  AlertDialog,
  AsyncButton,
  AudioPlayer,
  Button,
  Dialog,
  Select,
  TextArea,
  TextInput,
  useToast,
} from "../../shared/ui";
import type { CharacterPageContext } from "./characterContext";
import { VoiceDesignSlot } from "./VoiceDesignSlot";
import "./VoiceDesignDialog.css";

type Candidate = DesignSample & { text: string; provider: string; lang: string };

export function VoiceDesignDialog({
  api,
  ctx,
  onClose,
}: {
  api: VoiceDesignPlatform;
  ctx: CharacterPageContext;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [replaceId, setReplaceId] = useState("");
  const [createId, setCreateId] = useState("");
  const [speakerId, setSpeakerId] = useState("");
  const [remaining, setRemaining] = useState<number>();
  const [confirmed, setConfirmed] = useState(false);
  const [bound, setBound] = useState<{ id: string; active: boolean }>();
  const [target] = useState(() => ({ name: ctx.currentCharacterName, session: crypto.randomUUID() }));
  const [unavailable, setUnavailable] = useState(false);
  const [options, setOptions] = useState<VoiceDesignOptions>();
  const [provider, setProvider] = useState(VOICE_DESIGN_PROVIDERS[0].id);
  const [lang, setLang] = useState(language === "zh_CN" ? "zh" : language);
  const descriptionId = useId();
  const [description, setDescription] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [text, setText] = useState("");
  const [trialText, setTrialText] = useState("");
  const [trial, setTrial] = useState("");
  const [clips, setClips] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [polishError, setPolishError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const committing = busy === "save" || busy === "bind";
  const running = useRef<AbortController | null>(null);
  const spec = VOICE_DESIGN_PROVIDERS.find((p) => p.id === provider)!;
  const settings = options?.providers.find((p) => p.id === provider);
  const clip = clips.find((c) => c.id === selected);
  const local = spec.kind === "local";
  const seed = spec.kind === "seed";
  const modelOk = !spec.models.length || spec.models.includes(settings?.model ?? "");
  const lineLang = spec.languages.includes(lang) ? lang : spec.languages[0];
  const valid =
    modelOk &&
    (!seed || (confirmed && !!remaining)) &&
    Array.from(description.trim()).length <= spec.maxDescription &&
    Array.from(description.trim()).length >= spec.minDescription &&
    Array.from(text.trim()).length >= spec.minText &&
    Array.from(text.trim()).length <= spec.maxText;

  useEffect(() => {
    let active = true;
    void api
      .options()
      .then((result) => {
        if (!active) return;
        setOptions(result);
        const first = VOICE_DESIGN_PROVIDERS.find((p) =>
          result.providers.some((item) => item.id === p.id && item.ready && item.url),
        );
        if (first) setProvider(first.id);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
      running.current?.abort();
      void api.discard(target).catch(() => {});
    };
  }, [api, target]);

  async function run(kind: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(kind);
    setError("");
    setPolishError("");
    try {
      await fn(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = platformErrorCode(err)?.startsWith("voice_design.") ? formatPlatformError(err, t) : "";
        if (kind === "polish") setPolishError(message || t("error.voice_design.polish_failed"));
        else setError(message || t("error.voice_design.failed"));
      }
    } finally {
      running.current = null;
      setBusy("");
    }
  }

  function choose(id: string) {
    setSelected(id);
    setTrial("");
  }

  function editDescription(value: string) {
    setDescription(value);
    setSuggestion("");
    setPolishError("");
    setError("");
  }

  function polish() {
    void run("polish", async (signal) => {
      const result = await api.polish({ provider, description: description.trim() }, signal);
      if (!signal.aborted) setSuggestion(result.description);
    });
  }

  function resetSlot() {
    setConfirmed(false);
    setRemaining(undefined);
  }

  function generate() {
    if (seed) resetSlot();
    void run("generate", async (signal) => {
      const { samples } = await api.generate(
        {
          ...target,
          requestId: crypto.randomUUID(),
          provider,
          lang: lineLang,
          ...(spec.models.length ? { model: settings?.model } : {}),
          ...(seed ? { speakerId: speakerId.trim(), remaining, confirmed } : {}),
          description: description.trim(),
          text: text.trim(),
        },
        signal,
      );
      if (signal.aborted) return;
      setClips((prev) => [
        ...prev,
        ...samples.map((s) => ({ ...s, provider: spec.label, lang: lineLang, text: text.trim() })),
      ]);
      choose(samples[0].id);
    });
  }

  function bind(id: string, replace = false, create = false) {
    setReplaceId("");
    setCreateId("");
    void run("bind", async (signal) => {
      const result = await api.bind({ ...target, id, replace, ...(create ? { create: true } : {}) });
      if (result.status === "create") {
        if (!signal.aborted) setCreateId(id);
        return;
      }
      if (result.status === "confirm") {
        if (!signal.aborted) setReplaceId(id);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: configQueryKey, exact: true });
      if (!signal.aborted) setBound({ id, active: result.active });
    });
  }

  function save() {
    void run("save", async (signal) => {
      const lease = ctx.beginSectionBusy("character-voice-references");
      try {
        await lease.settled;
        if (signal.aborted) return;
        const saved = await api.save({ ...target, id: selected });
        ctx.replaceCharacterInCache(saved);
        ctx.invalidateCharacters();
        if (ctx.isSelectionActive(ctx.selectedCharacterKey, ctx.isCreating)) {
          ctx.patchDraft((current) => ({ ...current, voice_references: saved.voice_references ?? [] }));
        }
        showToast({ kind: "success", title: t("character.design.saved") });
        if (!signal.aborted) onClose();
      } finally {
        lease.release();
      }
    });
  }

  function close() {
    if (committing) return;
    if (clips.length || busy) setConfirm(true);
    else onClose();
  }

  return (
    <>
      <Dialog
        open
        title={t("character.design.title")}
        className="voice-design"
        closeLabel={t("common.close")}
        onClose={close}
        dismissible={!committing}
        footer={
          <>
            <Button onClick={close} disabled={committing}>
              {t("common.cancel")}
            </Button>
            <AsyncButton
              variant="primary"
              loading={busy === "save"}
              disabled={!clip || !!busy || ctx.voiceReferenceReadOnly}
              onClick={save}
            >
              {t("character.design.save")}
            </AsyncButton>
          </>
        }
      >
        <div className="voice-design__body">
          <div className="voice-design__selectors">
            <label>
              {t("character.design.provider")}
              <Select
                disabled={!!busy || !options}
                value={provider}
                onChange={(e) => {
                  resetSlot();
                  setSpeakerId("");
                  setProvider(e.target.value);
                  editDescription(description);
                }}
              >
                {VOICE_DESIGN_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t("character.design.lang")}
              <Select disabled={!!busy} value={lineLang} onChange={(e) => setLang(e.target.value)}>
                {spec.languages.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {options && (!settings?.ready || !settings.url) ? (
            <p role="status">{t(local ? "error.voice_design.local_model" : "error.voice_design.config")}</p>
          ) : null}
          {!modelOk && settings ? (
            <p role="status">
              {t("character.design.models", { current: settings.model ?? "", models: spec.models.join(", ") })}
            </p>
          ) : null}
          {spec.models.length > 0 && modelOk && <p>{t("character.design.target", { model: settings?.model ?? "" })}</p>}
          {seed && (
            <VoiceDesignSlot
              speakerId={speakerId}
              busy={busy}
              enabled={!!settings?.ready && modelOk}
              remaining={remaining}
              confirmed={confirmed}
              onConfirm={setConfirmed}
              onChange={(id) => {
                setSpeakerId(id);
                resetSlot();
                setError("");
              }}
              onCheck={() =>
                void run("check", async (signal) => {
                  resetSlot();
                  const result = await api.checkSlot({ provider, speakerId: speakerId.trim() }, signal);
                  if (!signal.aborted) setRemaining(result.remaining);
                })
              }
            />
          )}
          <div className="voice-design__heading">
            <label htmlFor={descriptionId}>
              {t("character.design.description", { min: spec.minDescription, max: spec.maxDescription })}
            </label>
            <AsyncButton
              icon={<Sparkles aria-hidden size={16} />}
              aria-describedby={descriptionId + "-notice"}
              disabled={
                !options || !!busy || !description.trim() || Array.from(description.trim()).length > spec.maxDescription
              }
              loading={busy === "polish"}
              onClick={polish}
            >
              {t("character.design.polish")}
            </AsyncButton>
          </div>
          <TextArea
            id={descriptionId}
            value={description}
            rows={2}
            maxLength={spec.maxDescription}
            disabled={!!busy}
            placeholder={t("character.design.example")}
            onChange={(e) => editDescription(e.target.value)}
          />
          <p id={descriptionId + "-notice"}>{t("character.design.polishNotice")}</p>
          {polishError && <p role="alert">{polishError}</p>}
          {suggestion && (
            <div className="voice-design__suggestion">
              <strong>{t("character.design.suggestion")}</strong>
              <div role="status">{suggestion}</div>
              <div className="voice-design__actions">
                <Button disabled={!!busy} onClick={() => editDescription(description)}>
                  {t("character.design.keep")}
                </Button>
                <Button variant="primary" disabled={!!busy} onClick={() => editDescription(suggestion)}>
                  {t("character.design.apply")}
                </Button>
              </div>
            </div>
          )}
          <label>
            {t("character.design.text", { min: spec.minText, max: spec.maxText })}
            <TextArea
              value={text}
              rows={3}
              maxLength={spec.maxText}
              disabled={!!busy}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {local && settings?.ready && <p>{t("character.design.offline")}</p>}
          {settings?.url && !local && clips.length < 3 ? (
            <p>
              {t("character.design.notice", { url: settings.url, count: Math.min(3 - clips.length, spec.maxPreviews) })}
            </p>
          ) : null}
          <AsyncButton
            disabled={!!busy || !!suggestion || !valid || !settings?.url || !settings.ready || clips.length >= 3}
            loading={busy === "generate"}
            onClick={generate}
          >
            {t("character.design.generate")}
          </AsyncButton>
          {clips.length === 3 ? <p>{t("error.voice_design.full")}</p> : null}
          {clips.map((item, i) => (
            <div key={item.id} className="voice-design__clip" data-active={item.id === selected}>
              <label>
                <input
                  type="radio"
                  name="candidate"
                  checked={item.id === selected}
                  disabled={!!busy}
                  onChange={() => choose(item.id)}
                />
                {t("character.design.sample", { index: i + 1 })} · {item.provider} · {item.lang}
              </label>
              <Button
                variant="ghost"
                disabled={!!busy}
                onClick={() =>
                  void run("discard", async () => {
                    await api.discard({ ...target, id: item.id });
                    const next = clips.filter((c) => c.id !== item.id);
                    setClips(next);
                    if (selected === item.id) choose(next[0]?.id ?? "");
                  })
                }
              >
                {t("common.delete")}
              </Button>
              <p>{item.text}</p>
              <AudioPlayer
                compact
                src={`data:audio/wav;base64,${item.audio}`}
                label={t("character.design.sample", { index: i + 1 })}
              />
            </div>
          ))}
          {clip?.canBind && (
            <p>{t(clip.requiresCreation ? "character.design.createHint" : "character.design.firstUse")}</p>
          )}
          {clip?.canBind &&
            (bound?.id === clip.id ? (
              <p role="status">
                {t(bound.active ? "character.design.bound" : "character.design.boundInactive", {
                  name: target.name,
                  provider: clip.provider,
                })}
              </p>
            ) : (
              <>
                <AsyncButton
                  disabled={!!busy || ctx.voiceReferenceReadOnly}
                  loading={busy === "bind"}
                  onClick={() => bind(clip.id)}
                >
                  {t("character.design.bind", { name: target.name, provider: clip.provider })}
                </AsyncButton>
                <p>{t("character.design.bindHint")}</p>
              </>
            ))}
          {clip &&
            (options?.canTrial ? (
              <>
                <TextInput
                  value={trialText}
                  aria-label={t("character.design.line")}
                  placeholder={t("character.design.line")}
                  disabled={!!busy}
                  maxLength={200}
                  onChange={(e) => {
                    setTrialText(e.target.value);
                    setTrial("");
                  }}
                />
                <AsyncButton
                  disabled={!!busy || !trialText.trim() || trialText.trim() === clip.text}
                  loading={busy === "trial"}
                  onClick={() =>
                    void run("trial", async (signal) => {
                      const result = await api.trial({ ...target, id: selected, text: trialText.trim() }, signal);
                      if (!signal.aborted) setTrial(result.audio);
                    })
                  }
                >
                  {t("character.design.trial")}
                </AsyncButton>
                {trial ? (
                  <AudioPlayer src={`data:audio/wav;base64,${trial}`} label={t("character.design.trial")} />
                ) : null}
              </>
            ) : (
              <p>{t("character.design.blocked")}</p>
            ))}
          {unavailable && <p role="alert">{t("error.voice_design.local")}</p>}
          {error ? <p role="alert">{error}</p> : null}
        </div>
      </Dialog>
      <AlertDialog
        open={!!createId}
        title={t("character.design.createTitle")}
        body={t("character.design.createHint")}
        confirmLabel={t("character.design.create")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        onCancel={() => setCreateId("")}
        onConfirm={() => bind(createId, false, true)}
      />
      <AlertDialog
        open={!!replaceId}
        title={t("character.design.replaceTitle")}
        body={t("character.design.replaceBody", { name: target.name, provider: clip?.provider ?? "" })}
        confirmLabel={t("character.design.replace")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        onCancel={() => setReplaceId("")}
        onConfirm={() => bind(replaceId, true)}
      />
      <AlertDialog
        open={confirm}
        title={t("character.design.leave")}
        body={t("character.design.discard")}
        confirmLabel={t("common.close")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        onCancel={() => setConfirm(false)}
        onConfirm={onClose}
      />
    </>
  );
}
