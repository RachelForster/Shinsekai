import { useState } from "react";
import { useI18n } from "../../shared/i18n";
import type { DesignTarget, VoiceDesignPlatform } from "../../shared/platform/slices/voiceDesignTypes";
import { AlertDialog, AsyncButton, useToast } from "../../shared/ui";
import type { CharacterPageContext } from "./characterContext";

interface SaveProps {
  api: VoiceDesignPlatform;
  ctx: CharacterPageContext;
  target: DesignTarget;
  selected?: string;
  busy: string;
  run: (kind: string, fn: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  onSaved: () => void;
}

export function VoiceDesignSave({ api, ctx, target, selected, busy, run, onSaved }: SaveProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [pending, setPending] = useState("");

  function save(id: string, replace: boolean) {
    setPending("");
    void run("save", async (signal) => {
      const lease = ctx.beginSectionBusy("character-voice");
      try {
        await lease.settled;
        if (signal.aborted || ctx.voiceReferenceReadOnly) return;
        const { refer_audio_path, prompt_text, prompt_lang } = ctx.draft;
        const result = await api.save({
          ...target,
          id,
          replace,
          hasDraft: !!(refer_audio_path || prompt_text || prompt_lang),
        });
        if (result.status === "confirm") {
          if (!signal.aborted) setPending(id);
          return;
        }
        const saved = result.character;
        ctx.replaceCharacterInCache(saved);
        ctx.invalidateCharacters();
        if (ctx.isSelectionActive(ctx.selectedCharacterKey, ctx.isCreating)) {
          ctx.patchDraft((current) => ({
            ...current,
            refer_audio_path: saved.refer_audio_path,
            prompt_text: saved.prompt_text,
            prompt_lang: saved.prompt_lang,
          }));
        }
        showToast({ kind: "success", title: t("character.design.saved") });
        if (!signal.aborted) onSaved();
      } finally {
        lease.release();
      }
    });
  }

  return (
    <>
      <AsyncButton
        variant="primary"
        loading={busy === "save"}
        disabled={!selected || !!busy || ctx.voiceReferenceReadOnly}
        onClick={() => selected && save(selected, false)}
      >
        {t("character.design.save")}
      </AsyncButton>
      <AlertDialog
        open={!!pending}
        title={t("character.design.replaceLocalTitle")}
        body={t("character.design.replaceLocalBody", { name: target.name })}
        confirmLabel={t("character.design.replace")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        onCancel={() => setPending("")}
        onConfirm={() => save(pending, true)}
      />
    </>
  );
}
