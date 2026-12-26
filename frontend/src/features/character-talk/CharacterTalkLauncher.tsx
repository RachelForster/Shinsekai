import { lazy, Suspense, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import { initialTalkCharacter, rememberTalkCharacter, talkCast } from "./talkCharacter";
import "./CharacterTalkLauncher.css";

const CharacterTalkWindow = lazy(() =>
  import("./CharacterTalkWindow").then(({ CharacterTalkWindow }) => ({ default: CharacterTalkWindow })),
);

/** The round picture at the foot of the sidebar; it opens a small window to talk to that character. */
export function CharacterTalkLauncher() {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const characters = useQuery({ enabled: !isPhone, queryKey: charactersQueryKey, queryFn: listCharacters });
  const [picked, setPicked] = useState("");
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [news, setNews] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The phone has no sidebar and talks on its own screens. A window that is only narrow for now
  // keeps its conversation.
  if (isPhone && !loaded) return null;

  const cast = characters.data && talkCast(characters.data);
  const character = cast && (cast.find((item) => item.name === picked) ?? initialTalkCharacter(cast));
  const name = character ? formatCharacterDisplayName(character, t) : "";
  const label = name ? t("quickTalk.with", { name }) : t("quickTalk.title");
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={news ? `${label} · ${t("quickTalk.unread")}` : label}
        className="talk-launcher"
        onClick={() => {
          setLoaded(true);
          setNews(false);
          setOpen(!open);
        }}
        ref={button}
        title={label}
        type="button"
      >
        <span className="talk-launcher__picture" data-news={news ? "true" : undefined}>
          {character ? (
            <Portrait
              active={false}
              alt=""
              ariaHidden
              crop={resolveSpritePortraitCrop(character, 0)}
              name={name}
              path={character.sprites[0]?.path}
              shape="circle"
              size={44}
            />
          ) : (
            <MessageCircle aria-hidden />
          )}
        </span>
        <span className="talk-launcher__text">
          <strong>{name || t("quickTalk.title")}</strong>
          {name ? <span>{t("quickTalk.title")}</span> : null}
        </span>
      </button>
      {loaded ? (
        <Suspense fallback={null}>
          <CharacterTalkWindow
            cast={cast}
            character={character}
            error={cast ? null : characters.error}
            onClose={close}
            onNews={() => setNews(true)}
            onPick={(next) => {
              rememberTalkCharacter(next);
              setPicked(next.name);
            }}
            onReload={() => void characters.refetch()}
            open={open && !isPhone}
          />
        </Suspense>
      ) : null}
    </>
  );
}
