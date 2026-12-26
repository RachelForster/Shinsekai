import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { ChevronDown, SquarePen, X } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../shared/platform/runtimeTarget";
import type { Character } from "../../shared/platform/types";
import { Button, IconButton, QueryErrorState } from "../../shared/ui";
import type { OnboardingStepId } from "../onboarding/onboardingUtils";
import { CharacterCast } from "../quick-chat/CharacterCast";
import { TalkConversation } from "./TalkConversation";
import "./CharacterTalkWindow.css";

interface CharacterTalkWindowProps {
  /** Missing until the characters are read. */
  cast?: readonly Character[];
  character?: Character;
  /** Why the characters could not be read. */
  error: unknown;
  onClose: () => void;
  /** Something to see arrived while the window was closed. */
  onNews: () => void;
  onPick: (character: Character) => void;
  onReload: () => void;
  open: boolean;
}

/** The small window beside the sidebar. It stays loaded while closed, and so does the conversation. */
export function CharacterTalkWindow({
  cast,
  character,
  error,
  onClose,
  onNews,
  onPick,
  onReload,
  open,
}: CharacterTalkWindowProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  /** The name under the picker's mark while it is open; the keyboard moves it without changing who is there. */
  const [looking, setLooking] = useState("");
  const [round, setRound] = useState(0);
  const section = useRef<HTMLElement>(null);
  const picking = !!looking && !!character;
  const name = character ? formatCharacterDisplayName(character, t) : t("quickTalk.title");
  /** The guide has a page for just this; without the guide, the full page does it. */
  const setUp = (activeStep: OnboardingStepId, page: string) => {
    onClose();
    if (isDesktopOnlyFeaturesHidden()) navigate(page);
    else navigate("/settings/onboarding", { state: { activeStep } });
  };
  const choose = (next: string) => {
    const picked = cast?.find((item) => item.name === next);
    setLooking("");
    if (picked && picked.name !== character?.name) onPick(picked);
  };
  // With nobody to talk to there is no box to write in; the keyboard still has to reach the window.
  const empty = !character;
  useEffect(() => {
    if (open && empty) section.current?.focus();
  }, [empty, open]);
  return createPortal(
    <section
      aria-label={t("quickTalk.title")}
      className="character-talk"
      hidden={!open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        if (picking) setLooking("");
        else onClose();
      }}
      ref={section}
      role="dialog"
      tabIndex={-1}
    >
      <header className="character-talk__header">
        {character ? (
          <button
            aria-expanded={picking}
            className="character-talk__who"
            onClick={() => setLooking(picking ? "" : character.name)}
            title={t("quickTalk.change")}
            type="button"
          >
            <Portrait
              active={false}
              alt=""
              ariaHidden
              crop={resolveSpritePortraitCrop(character, 0)}
              name={name}
              path={character.sprites[0]?.path}
              shape="circle"
              size={34}
            />
            <span>{name}</span>
            <ChevronDown aria-hidden />
          </button>
        ) : (
          <h2 className="character-talk__title">{name}</h2>
        )}
        {character ? (
          <IconButton
            label={t("quickTalk.fresh")}
            onClick={() => {
              setLooking("");
              setRound(round + 1);
            }}
          >
            <SquarePen aria-hidden />
          </IconButton>
        ) : null}
        <IconButton label={t("common.close")} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </header>
      {picking && character ? (
        <div
          className="character-talk__cast"
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            choose(looking);
          }}
        >
          <CharacterCast
            characters={cast ?? []}
            label={t("quickTalk.change")}
            onPick={(next, byPointer) => (byPointer ? choose(next) : setLooking(next))}
            selected={looking}
            variant="row"
          />
        </div>
      ) : null}
      {character ? (
        <TalkConversation
          hidden={picking}
          key={`${round} ${character.id || character.name}`}
          name={character.name}
          onConnectAi={() => setUp("api", "/settings/api")}
          onNews={onNews}
          open={open}
          title={name}
        />
      ) : error ? (
        <QueryErrorState
          error={error}
          onRetry={onReload}
          retryLabel={t("common.retry")}
          title={t("quickTalk.charactersFailed")}
        />
      ) : !cast ? (
        <p className="character-talk__missing" role="status">
          {t("common.loading")}
        </p>
      ) : (
        <div className="character-talk__missing">
          <h3>{t("quickChat.needCharacter.title")}</h3>
          <p>{t("quickChat.needCharacter.body")}</p>
          <Button onClick={() => setUp("characters", "/settings/characters")} variant="primary">
            {t("quickChat.needCharacter.action")}
          </Button>
        </div>
      )}
    </section>,
    document.body,
  );
}
