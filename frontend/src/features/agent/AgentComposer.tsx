import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ImagePlus, Send, X } from "lucide-react";
import { agentApi } from "../../entities/agent/repository";
import { useI18n, type MessageKey } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import { createStandaloneTemplateTranslator } from "../../shared/platform/standalone/ai/standaloneTemplateLocales";
import "./agentImage.css";

class ImageSendError extends Error {
  constructor(readonly key: Extract<MessageKey, `agent.image.${string}`>) {
    super(key);
  }
}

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
// Keep a small in-memory preview only. The original never enters task history.
function makeThumbnail(image: HTMLImageElement) {
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 240 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    return undefined;
  }
}
const empty: Draft = { text: "" };

export function useAgentComposer(selected: string, refresh: () => Promise<void>) {
  const { t, language } = useI18n();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [thumbnails, setThumbnails] = useState(new Map<string, string>());
  const picker = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const requests = useRef(new Map<string, Request>());
  const readers = useRef(new Map<string, FileReader>());
  const [reading, setReading] = useState<Record<string, boolean>>({});
  const draft = drafts[selected] ?? empty;
  function update(session: string, patch: Partial<Draft>) {
    setDrafts((all) => ({ ...all, [session]: { ...(all[session] ?? empty), error: undefined, ...patch } }));
  }
  function forget(session: string) {
    const reader = readers.current.get(session);
    readers.current.delete(session);
    reader?.abort();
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
        const describe = agentApi().describeImage;
        if (!describe) throw new ImageSendError("agent.image.unavailable");
        let description: string;
        try {
          description = (
            await describe(image, createStandaloneTemplateTranslator(language)("agent_image_description"))
          ).description.trim();
          if (!description) throw new Error();
        } catch {
          throw new ImageSendError("agent.image.failed");
        }
        const message = [
          text.trim() || t("agent.image.question"),
          t("agent.image.context"),
          JSON.stringify(description),
        ].join("\n\n");
        if (message.length > 64000) throw new ImageSendError("agent.image.long");
        request.message = message;
      }
      try {
        return await agentApi().submitTask(session, { requestId: request.id, text: request.message });
      } catch {
        throw new ImageSendError("agent.image.retry");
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
    const file = files[0];
    send.reset();
    if (
      files.length !== 1 ||
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      !file.size ||
      file.size > 16 * 1024 * 1024
    ) {
      update(selected, { error: "agent.image.invalid" });
      return;
    }
    const reader = new FileReader();
    readers.current.set(selected, reader);
    setReading((all) => ({ ...all, [selected]: true }));
    reader.onloadend = () => {
      if (readers.current.get(selected) !== reader) return;
      readers.current.delete(selected);
      setReading((all) => ({ ...all, [selected]: false }));
      if (
        typeof reader.result === "string" &&
        /^(data:image\/png;base64,iVBORw0KGg|data:image\/jpeg;base64,\/9j\/|data:image\/webp;base64,UklGR.{6}XRUJQ)/.test(
          reader.result,
        )
      ) {
        if (reader.result !== draft.image) update(selected, { image: reader.result, thumbnail: undefined });
      } else update(selected, { error: "agent.image.invalid" });
    };
    reader.readAsDataURL(file);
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
          accept="image/png,image/jpeg,image/webp"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) attach(e.target.files);
            e.target.value = "";
          }}
        />
        {draft.image && (
          <div className="agent-image">
            <img
              alt={t("agent.image.attach")}
              src={draft.image}
              onLoad={({ currentTarget }) => {
                if (draft.thumbnail === undefined && currentTarget.naturalWidth && currentTarget.naturalHeight)
                  update(selected, { thumbnail: makeThumbnail(currentTarget) ?? null });
              }}
              onError={() => update(selected, { image: undefined, thumbnail: undefined, error: "agent.image.invalid" })}
            />
            <small>{t("agent.image.privacy")}</small>
            <Button
              type="button"
              aria-label={t("agent.image.remove")}
              disabled={disabled}
              onClick={() => {
                send.reset();
                update(selected, { image: undefined, thumbnail: undefined });
              }}
            >
              <X size={16} />
            </Button>
          </div>
        )}
        {draft.error && (
          <p role="alert" className="agent-error">
            {t(draft.error)}
          </p>
        )}
        {send.error && send.variables.session === selected && (
          <p role="alert" className="agent-error">
            {send.error instanceof ImageSendError ? t(send.error.key) : send.error.message}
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
