import { useMutation, useQueryClient } from "@tanstack/react-query";

import { charactersQueryKey, ensureCharacterBriefs } from "../../../entities/character/repository";
import { useI18n } from "../../../shared/i18n";
import { useToast } from "../../../shared/ui";
import { compatibleInitialSpritePath } from "../../chat-startup/initialSpriteSelection";
import type { CharacterConfigCommit } from "../CharacterConfigDialog";
import { rememberPlayer } from "./playerPreference";
import type { TemplateSessionState } from "./useTemplateSessionState";

export function useTemplateCharacterRoleActions(state: TemplateSessionState) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();

  const ensureBriefsMutation = useMutation({
    mutationFn: ensureCharacterBriefs,
  });

  const ensureSupportingBriefs = async (secondary: string[]) => {
    const result = await ensureBriefsMutation.mutateAsync(secondary);
    if (result.characters.length) {
      const updated = new Map(result.characters.map((character) => [character.name, character]));
      queryClient.setQueryData(charactersQueryKey, (current: typeof state.characters = []) =>
        current.map((character) => updated.get(character.name) ?? character),
      );
    }
  };

  const confirmCharacterConfig = async (next: CharacterConfigCommit) => {
    state.setCharacterDialogError("");
    const effectivePlayer =
      state.setup.characterConstraints.allowPlayerCharacter && next.selectedCharacters.includes(next.playerCharacter)
        ? next.playerCharacter
        : "";
    const resolvedMode = next.characterPromptMode;
    let resolvedPrimary = next.primaryCharacters;

    if (resolvedMode === "compact") {
      const secondary = next.selectedCharacters.filter(
        (name) => name !== effectivePlayer && !resolvedPrimary.includes(name),
      );
      try {
        await ensureSupportingBriefs(secondary);
      } catch (error) {
        const message = error instanceof Error ? error.message : t("character.error.aiFallback");
        state.setCharacterDialogError(message);
        showToast({
          kind: "error",
          message,
          title: t("template.primaryCharacters.title"),
        });
        return;
      }
    } else if (resolvedMode === "full") {
      resolvedPrimary = next.selectedCharacters;
    }

    state.setSelectedCharacters(next.selectedCharacters);
    state.setCharacterPromptMode(resolvedMode);
    state.setPrimaryCharacters(resolvedPrimary);
    if (state.setup.characterConstraints.allowPlayerCharacter) rememberPlayer(state.characters, effectivePlayer);
    state.setPlayerCharacter(effectivePlayer);
    state.setReadPlayerSpeech(Boolean(effectivePlayer && next.readPlayerSpeech));
    state.setAllowPlayerDialogue(next.allowPlayerDialogue);
    state.setInitSpritePath((path) =>
      compatibleInitialSpritePath({
        characters: state.characters,
        path,
        preserveUnknown: false,
        selectedCharacters: next.selectedCharacters,
      }),
    );
    state.setCharacterDialogOpen(false);
  };

  const useAllCharactersAsPrimary = () => {
    state.setPrimaryCharacters(state.selectedCharacters);
    state.setCharacterPromptMode("full");
    state.setPrimaryCharacterDialogOpen(false);
  };

  const confirmPrimaryCharacters = async (nextPrimaryCharacters: string[]) => {
    const primary = nextPrimaryCharacters.filter((name) => state.selectedCharacters.includes(name));
    const secondary = state.selectedCharacters.filter(
      (name) => name !== state.effectivePlayerCharacter && !primary.includes(name),
    );
    try {
      await ensureSupportingBriefs(secondary);
      state.setPrimaryCharacters(primary);
      state.setCharacterPromptMode("compact");
      state.setPrimaryCharacterDialogOpen(false);
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.aiFallback"),
        title: t("template.primaryCharacters.title"),
      });
    }
  };

  return {
    confirmCharacterConfig,
    confirmPrimaryCharacters,
    ensureBriefsMutation,
    useAllCharactersAsPrimary,
  };
}
