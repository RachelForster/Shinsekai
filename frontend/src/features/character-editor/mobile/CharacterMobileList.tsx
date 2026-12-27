import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FolderInput, Globe, Lock, Plus, Search, UserRound } from "lucide-react";

import { characterAvatarType } from "../../../entities/character/assets";
import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { openExternal } from "../../../entities/files/repository";
import { avatarFormat } from "../../../modules/character-visual";
import { Portrait, resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import { getCharacterDisplayName } from "../../../shared/playerCharacterOptions";
import {
  BottomSheet,
  BottomSheetAction,
  EmptyState,
  MobileAddButton,
  MobileBatchButton,
  MobileTopBarSlot,
  PathPickerDialog,
  QueryErrorState,
  TextInput,
} from "../../../shared/ui";
import type { CharacterPageContext } from "../characterContext";
import {
  CHARACTER_IMPORT_EXTENSIONS,
  CHARACTER_RESOURCES_URL,
  isSelfPersonaCharacter,
  normalizeSpriteGroupName,
} from "../characterEditorUtils";
import { mobileCharacterRouteValue } from "../mobileCharacterRoute";
import { CharacterMobileBarButton } from "./CharacterMobileBarButton";
import { useLockedCharacterIds } from "./useLockedCharacterIds";
import "./CharacterMobileList.css";

interface CharacterMobileListProps {
  ctx: CharacterPageContext;
  onCreate: () => void;
  onOpen: (character: Character) => void;
  onOpenBatchManage?: () => void;
}

/** The phone's first character screen: one card per character, and a button that adds one. */
export function CharacterMobileList({ ctx, onCreate, onOpen, onOpenBatchManage }: CharacterMobileListProps) {
  const { t } = useI18n();
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const lockedIds = useLockedCharacterIds(ctx.data);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");

  const needle = searching ? query.trim().toLowerCase() : "";
  const visible = useMemo(
    () =>
      needle
        ? ctx.data.filter((character) =>
            [character.name, getCharacterDisplayName(character)].some((name) => name.toLowerCase().includes(needle)),
          )
        : ctx.data,
    [ctx.data, needle],
  );

  const summaryOf = (character: Character) => {
    if (isSelfPersonaCharacter(character)) {
      return t("character.mobile.summary.persona");
    }
    const kind = characterAvatarType(character);
    if (kind !== "static") {
      return t("character.mobile.summary.model", { format: avatarFormat(kind)?.label ?? kind });
    }
    if (!character.sprites.length) {
      return t("character.mobile.summary.noSprites");
    }
    return t("character.mobile.summary.sprites", {
      groups: new Set(character.sprites.map((sprite) => normalizeSpriteGroupName(sprite.group))).size,
      sprites: character.sprites.length,
    });
  };

  const closeAdd = () => setAddOpen(false);
  // The cards stay open to taps while an import runs, so it must not take the page away from what is opened by then.
  const importInBackground = (paths: string[]) => ctx.importCharacters(paths, { open: false });

  return (
    <>
      {ctx.data.length > 0 ? (
        <MobileTopBarSlot slot="end">
          <CharacterMobileBarButton
            aria-pressed={searching}
            label={t("character.mobile.search")}
            onClick={() => {
              setSearching((current) => !current);
              setQuery("");
            }}
          >
            <Search aria-hidden />
          </CharacterMobileBarButton>
        </MobileTopBarSlot>
      ) : null}
      {onOpenBatchManage && ctx.data.length > 0 ? (
        <MobileBatchButton disabled={ctx.identityPending || ctx.savePending} onClick={onOpenBatchManage} />
      ) : null}

      {searching ? (
        <TextInput
          aria-label={t("character.mobile.search")}
          autoFocus
          className="character-mobile-list__search"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("character.mobile.search")}
          type="search"
          value={query}
        />
      ) : null}

      {charactersQuery.isLoading ? (
        <p className="character-mobile-list__status" role="status">
          {t("character.loading")}
        </p>
      ) : null}
      {charactersQuery.isError ? (
        <QueryErrorState
          error={charactersQuery.error}
          onRetry={() => void charactersQuery.refetch()}
          retryLabel={t("common.retry")}
          title={t("common.operationFailed")}
        />
      ) : null}
      {!charactersQuery.isLoading && !charactersQuery.isError && !ctx.data.length ? (
        <EmptyState body={t("character.emptyBody")} title={t("character.emptyTitle")} />
      ) : null}
      {ctx.data.length > 0 && !visible.length ? (
        <EmptyState
          body={t("character.mobile.searchEmptyBody")}
          title={t("character.mobile.searchEmptyTitle", { query: query.trim() })}
        />
      ) : null}

      {visible.length ? (
        <ul aria-label={t("character.listTitle")} className="character-mobile-list">
          {visible.map((character) => {
            const name = getCharacterDisplayName(character);
            const spriteIndex =
              character.portrait_sprite_index !== undefined && character.sprites[character.portrait_sprite_index]
                ? character.portrait_sprite_index
                : 0;
            return (
              <li key={mobileCharacterRouteValue(character)}>
                <button className="character-mobile-card" onClick={() => onOpen(character)} type="button">
                  <span className="character-mobile-card__picture">
                    <Portrait
                      active={false}
                      alt=""
                      ariaHidden
                      crop={resolveSpritePortraitCrop(character, spriteIndex)}
                      fallback={<UserRound aria-hidden className="character-mobile-card__placeholder" />}
                      loading="lazy"
                      name={name}
                      path={character.sprites[spriteIndex]?.path}
                    />
                    {character.id && lockedIds.has(character.id) ? (
                      <span
                        aria-label={t("character.mobile.locked")}
                        className="character-mobile-card__lock"
                        role="img"
                      >
                        <Lock aria-hidden />
                      </span>
                    ) : null}
                  </span>
                  <span className="character-mobile-card__text">
                    <span className="character-mobile-card__title">
                      <span
                        aria-hidden
                        className="character-mobile-card__dot"
                        style={{ background: character.color }}
                      />
                      <strong className="character-mobile-card__name">{name}</strong>
                    </span>
                    <span className="character-mobile-card__summary">{summaryOf(character)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <MobileAddButton
        busy={ctx.importPending}
        disabled={ctx.importPending}
        kind="character"
        label={t("character.mobile.add.title")}
        onClick={() => setAddOpen(true)}
        opensSheet
      />

      <BottomSheet
        closeLabel={t("common.close")}
        onClose={closeAdd}
        open={addOpen}
        title={t("character.mobile.add.title")}
      >
        <BottomSheetAction
          description={t("character.mobile.add.createHint")}
          icon={<Plus />}
          label={t("character.mobile.add.create")}
          onClick={() => {
            closeAdd();
            onCreate();
          }}
        />
        <BottomSheetAction
          description={t("character.mobile.add.importHint")}
          icon={<FolderInput />}
          label={t("character.mobile.add.import")}
          onClick={() => {
            closeAdd();
            setImportOpen(true);
          }}
        />
        <BottomSheetAction
          description={t("character.mobile.add.communityHint")}
          icon={<Globe />}
          label={t("character.mobile.add.community")}
          onClick={() => {
            closeAdd();
            void openExternal(CHARACTER_RESOURCES_URL);
          }}
        />
      </BottomSheet>

      <PathPickerDialog
        acceptedExtensions={CHARACTER_IMPORT_EXTENSIONS}
        multiple
        onClose={() => setImportOpen(false)}
        onSelect={(path) => importInBackground([path])}
        onSelectMany={importInBackground}
        open={importOpen}
        title={t("character.mobile.add.import")}
      />
    </>
  );
}
