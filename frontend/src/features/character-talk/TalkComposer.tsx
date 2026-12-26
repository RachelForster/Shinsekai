import { useRef, useState, type RefObject } from "react";
import { ArrowUp, ImagePlus } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { IconButton } from "../../shared/ui";
import { AttachedPicture } from "../agent/AttachedPicture";
import { describePicture, PICTURE_ACCEPT, readPicture } from "../agent/pictureMessage";
import type { TalkLine } from "./useCharacterTalk";

interface Picture {
  image: string;
  /** Missing until the browser has shown the picture. */
  thumbnail?: string | null;
}

/** The box to write in; a screenshot can go with the line. */
export function TalkComposer({
  input,
  onSend,
  pending,
}: {
  input: RefObject<HTMLTextAreaElement>;
  onSend: (line: TalkLine) => void;
  pending: boolean;
}) {
  const { language, t } = useI18n();
  const [draft, setDraft] = useState("");
  const [picture, setPicture] = useState<Picture | null>(null);
  const [refused, setRefused] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const text = draft.trim();
  const ready = !pending && (picture ? picture.thumbnail !== undefined : !!text);

  const attach = async (files: FileList) => {
    try {
      const image = await readPicture(files);
      setPicture({ image });
      setRefused(false);
    } catch {
      setRefused(true);
    }
    input.current?.focus();
  };
  const submit = () => {
    if (!ready) return;
    onSend(
      picture
        ? {
            compose: () => describePicture({ image: picture.image, language, text }, t),
            picture: picture.thumbnail ?? picture.image,
            text,
          }
        : { text },
    );
    setDraft("");
    setPicture(null);
    setRefused(false);
  };

  return (
    <form
      className="talk__composer"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        void attach(event.dataTransfer.files);
      }}
      onPaste={(event) => {
        if (!event.clipboardData.files?.length) return;
        event.preventDefault();
        void attach(event.clipboardData.files);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {picture ? (
        <AttachedPicture
          disabled={false}
          image={picture.image}
          onBroken={() => {
            setPicture(null);
            setRefused(true);
          }}
          onLoaded={(thumbnail) => setPicture({ image: picture.image, thumbnail })}
          onRemove={() => setPicture(null)}
        />
      ) : null}
      {refused ? (
        <p className="talk__refused" role="alert">
          {t("agent.image.invalid")}
        </p>
      ) : null}
      <input
        accept={PICTURE_ACCEPT}
        hidden
        onChange={(event) => {
          if (event.target.files?.length) void attach(event.target.files);
          event.target.value = "";
        }}
        ref={picker}
        type="file"
      />
      <IconButton className="talk__attach" label={t("agent.image.attach")} onClick={() => picker.current?.click()}>
        <ImagePlus aria-hidden />
      </IconButton>
      <textarea
        aria-label={t("quickTalk.message")}
        maxLength={8000}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={t("quickTalk.message")}
        ref={input}
        rows={1}
        value={draft}
      />
      <IconButton className="talk__send" disabled={!ready} label={t("quickTalk.send")} type="submit">
        <ArrowUp aria-hidden />
      </IconButton>
    </form>
  );
}
