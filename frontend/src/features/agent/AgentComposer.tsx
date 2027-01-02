import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ImagePlus, Send } from "lucide-react";
import { agentApi } from "../../entities/agent/repository";
import { useI18n, type MessageKey } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import { AttachedPicture } from "./AttachedPicture";
import { describePicture, PICTURE_ACCEPT, PictureError, readPicture } from "./pictureMessage";

interface Draft {
  text: string;
  image?: string;
  // Undefined while decoding, null if the browser cannot encode a thumbnail.
  thumbnail?: string | null;
  error?: MessageKey;
}
interface Request {
  id: string;
  draft: Draft;
  message?: string;
}
const empty: Draft = { text: "" };

export function useAgentComposer(selected: string, refresh: () => Promise<void>) {
  const { t, language } = useI18n();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [thumbnails, setThumbnails] = useState(new Map<string, string>());
  const picker = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const requests = useRef(new Map<string, Request>());
  /** The picture each session is waiting for; a newer one or a closed session replaces it. */
  const awaited = useRef(new Map<string, Promise<string>>());
  const [reading, setReading] = useState<Record<string, boolean>>({});
  const draft = drafts[selected] ?? empty;
  function update(session: string, patch: Partial<Draft>) {
    setDrafts((all) => ({ ...all, [session]: { ...(all[session] ?? empty), error: undefined, ...patch } }));
  }
  function forget(session: string) {
    awaited.current.delete(session);
    requests.current.delete(session);
    setReading((all) => ({ ...all, [session]: false }));
    setDrafts((all) => {
      const next = { ...all };
      delete next[session];
      return next;
    });
  }
  const send = useMutation({
    gcTime: 0,
    mutationFn: async ({ session, request }: { session: string; request: Request }) => {
      const { image, text } = request.draft;
      if (!image) return agentApi().submitTask(session, { requestId: request.id, text: text.trim() });
      if (!request.message) {
        request.message = await describePicture({ image, language, text }, t);
      }
      try {
        return await agentApi().submitTask(session, { requestId: request.id, text: request.message });
      } catch {
        throw new PictureError("agent.image.retry");
      }
    },
    onSuccess: async ({ taskId }, { session, request }) => {
      const thumbnail = request.draft.thumbnail;
      if (thumbnail)
        setThumbnails((current) => new Map([...current.entries(), [taskId, thumbnail] as const].slice(-32)));
      forget(session);
      await refresh();
    },
  });
  const sending = send.isPending ? send.variables.session : undefined;
  const disabled = send.isPending || !!reading[selected];
  function attach(files: FileList) {
    if (disabled || !files.length) return;
    send.reset();
    const reading = readPicture(files);
    awaited.current.set(selected, reading);
    setReading((all) => ({ ...all, [selected]: true }));
    const settle = (patch: Partial<Draft>) => {
      if (awaited.current.get(selected) !== reading) return;
      awaited.current.delete(selected);
      setReading((all) => ({ ...all, [selected]: false }));
      update(selected, patch);
    };
    reading.then(
      (image) => settle(image === draft.image ? {} : { image, thumbnail: undefined }),
      () => settle({ error: "agent.image.invalid" }),
    );
  }
  function form(available: boolean) {
    const canSend = available && !disabled && (draft.image ? draft.thumbnail !== undefined : !!draft.text.trim());
    function submit() {
      if (!canSend) return;
      let request = requests.current.get(selected);
      // Compare at submission so undoing edits preserves retries after a lost acknowledgement.
      if (!request || request.draft.text.trim() !== draft.text.trim() || request.draft.image !== draft.image) {
        request = { draft, id: crypto.randomUUID() };
        requests.current.set(selected, request);
      }
      send.mutate({ session: selected, request });
    }
    return (
      <form
        className="agent-composer"
        key={selected}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            attach(e.dataTransfer.files);
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files?.length) {
            e.preventDefault();
            attach(e.clipboardData.files);
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          hidden
          ref={picker}
          type="file"
          accept={PICTURE_ACCEPT}
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) attach(e.target.files);
            e.target.value = "";
          }}
        />
        {draft.image && (
          <AttachedPicture
            disabled={disabled}
            image={draft.image}
            onBroken={() => update(selected, { image: undefined, thumbnail: undefined, error: "agent.image.invalid" })}
            onLoaded={(thumbnail) => {
              if (draft.thumbnail === undefined) update(selected, { thumbnail });
            }}
            onRemove={() => {
              send.reset();
              update(selected, { image: undefined, thumbnail: undefined });
            }}
          />
        )}
        {draft.error && (
          <p role="alert" className="agent-error">
            {t(draft.error)}
          </p>
        )}
        {send.error && send.variables.session === selected && (
          <p role="alert" className="agent-error">
            {send.error instanceof PictureError ? t(send.error.key) : send.error.message}
          </p>
        )}
        <textarea
          aria-label={t("agent.message")}
          disabled={send.isPending}
          maxLength={64000}
          onChange={(e) => update(selected, { text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t("agent.placeholder")}
          ref={composer}
          rows={3}
          value={draft.text}
        />
        <div className="agent-composer__footer">
          <Button
            type="button"
            aria-label={t("agent.image.attach")}
            title={t("agent.image.attach")}
            disabled={disabled}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus aria-hidden />
          </Button>
          <small>{t("agent.sendHint")}</small>
          <Button
            aria-label={t("agent.send")}
            disabled={!canSend}
            icon={<Send aria-hidden />}
            loading={sending === selected}
            type="submit"
            variant="primary"
          >
            {t("agent.send")}
          </Button>
        </div>
      </form>
    );
  }
  return { form, composer, sending, forget, thumbnails };
}
