import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  SELF_PERSONA_ID,
  SELF_PERSONA_NAME,
  SELF_PERSONA_SPRITE_PREFIX,
} from "../../../../shared/playerCharacterOptions";
import { sampleConfig } from "../../../../shared/platform/sampleData";
import type { ChatLaunchPayload } from "../../../../shared/platform/slices/chatTypes";
import type { TemplateLaunchSession } from "../../../../shared/platform/slices/workspaceTypes";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { cascadeStandaloneCharacterDelete } from "../../../../shared/platform/standalone/storage/characterDeleteCascade";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  StandaloneSessionStore,
  type StandaloneSessionRecord,
} from "../../../../shared/platform/standalone/storage/sessionStore";

const HISTORY = "./data/history/standalone-delete.json";
const MANUAL_HISTORY = "./data/history/standalone-delete-manual.json";

function editor(overrides: Partial<TemplateLaunchSession>): TemplateLaunchSession {
  return {
    selectedCharacters: [],
    system: "",
    ...overrides,
  } as TemplateLaunchSession;
}

function record(sessionId: string, cast: string[], payload: Partial<ChatLaunchPayload>): StandaloneSessionRecord {
  return {
    sessionId,
    historyPath: `./data/history/${sessionId}.json`,
    characters: [...cast],
    primaryCharacters: [...cast],
    payload: { characters: [...cast], primaryCharacters: [...cast], ...payload },
  } as StandaloneSessionRecord;
}

const named = (name: string) => ({ ...structuredClone(sampleConfig.characters[0]), id: name, name });

function cascade(name: string, templateSession: TemplateLaunchSession | null, sessions: StandaloneSessionRecord[]) {
  return cascadeStandaloneCharacterDelete({
    name,
    // The character is already gone from the list when the cascade runs.
    characters: [named("Alice")],
    backgrounds: structuredClone(sampleConfig.background_list),
    systemConfig: structuredClone(sampleConfig.system_config),
    templateSession,
    sessions,
  });
}

describe("deleting a character in the standalone app", () => {
  it("takes the name out of every saved conversation and of the settings kept inside it", () => {
    const plain = record("plain", ["Mika", "Alice"], {
      playerCharacter: "Mika",
      system: "PROMPT WITH MIKA",
      editorSession: editor({
        playerCharacter: "Mika",
        selectedCharacters: ["Mika", "Alice"],
        primaryCharacters: ["Mika"],
        system: "EDITOR PROMPT WITH MIKA",
      }),
    });
    const manual = record("manual", ["Alice", " mika "], {
      playerCharacter: "Alice",
      system: "WRITTEN BY HAND",
      editorSession: editor({ selectedCharacters: ["Alice", "MIKA"], system: "BY HAND", systemManuallyEdited: true }),
    });
    const story = record("story", ["Mika"], { storyPath: "stories/a.json", system: "STORY PROMPT" });
    const other = record("other", ["Alice"], { playerCharacter: "Alice", system: "PROMPT WITH ALICE" });
    const sessions = [plain, manual, story, other];
    const before = structuredClone(sessions);

    const result = cascade("Mika", null, sessions);

    expect(sessions).toEqual(before);
    expect(result.templateSessionChanged).toBe(false);
    expect(result.updatedSessions.map((session) => session.sessionId)).toEqual(["plain", "manual", "story"]);
    const [nextPlain, nextManual, nextStory] = result.updatedSessions;
    expect(nextPlain.characters).toEqual(["Alice"]);
    expect(nextPlain.primaryCharacters).toEqual(["Alice"]);
    expect(nextPlain.payload.characters).toEqual(["Alice"]);
    expect(nextPlain.payload.primaryCharacters).toEqual(["Alice"]);
    expect(nextPlain.payload.playerCharacter).toBe("");
    expect(nextPlain.payload.system).toBe("");
    expect(nextPlain.payload.editorSession).toMatchObject({
      playerCharacter: "",
      selectedCharacters: ["Alice"],
      primaryCharacters: [],
      system: "",
    });
    // A prompt the user wrote, or one a story owns, is theirs to change.
    expect(nextManual.characters).toEqual(["Alice"]);
    expect(nextManual.payload.playerCharacter).toBe("Alice");
    expect(nextManual.payload.system).toBe("WRITTEN BY HAND");
    expect(nextManual.payload.editorSession).toMatchObject({ selectedCharacters: ["Alice"], system: "BY HAND" });
    expect(nextStory.characters).toEqual([]);
    expect(nextStory.payload.system).toBe("STORY PROMPT");
    expect(JSON.stringify(result.updatedSessions).toLowerCase()).not.toContain('"mika"');
  });

  it("takes the name out of the template being edited", () => {
    const template = editor({
      playerCharacter: "Mika",
      selectedCharacters: ["Mika", "Alice"],
      primaryCharacters: ["Mika", "Alice"],
      system: "OLD PROMPT",
    });
    expect(cascade("Mika", template, []).templateSessionChanged).toBe(true);
    expect(template).toMatchObject({
      playerCharacter: "",
      selectedCharacters: ["Alice"],
      primaryCharacters: ["Alice"],
    });
    expect(template.system).toContain("Alice");
    expect(template.system).not.toContain("OLD PROMPT");

    const alone = editor({ selectedCharacters: ["Mika"], system: "OLD PROMPT" });
    expect(cascade("Mika", alone, []).templateSessionChanged).toBe(true);
    expect(alone).toMatchObject({ selectedCharacters: [], system: "" });

    const manual = editor({ selectedCharacters: ["Mika"], system: "BY HAND", systemManuallyEdited: true });
    cascade("Mika", manual, []);
    expect(manual).toMatchObject({ selectedCharacters: [], system: "BY HAND" });

    const untouched = editor({ selectedCharacters: ["Alice"], system: "KEPT" });
    expect(cascade("Mika", untouched, []).templateSessionChanged).toBe(false);
    expect(cascade("", untouched, [record("x", [""], {})])).toEqual({
      templateSessionChanged: false,
      updatedSessions: [],
    });
    expect(untouched).toMatchObject({ selectedCharacters: ["Alice"], system: "KEPT" });
  });
});

describe("deleting the persona and opening the standalone app again", () => {
  beforeEach(async () => {
    await clearAllStandaloneStorage();
  });

  afterEach(async () => {
    await clearAllStandaloneStorage();
  });

  it("keeps the persona out of the template and of conversations started before", async () => {
    const first = createStandalonePlatform({ target: "toy" });
    const initial = (await first.templates.getSession()) as TemplateLaunchSession;
    const persona = await first.characters.save({
      ...structuredClone(sampleConfig.characters[0]),
      id: SELF_PERSONA_ID,
      name: SELF_PERSONA_NAME,
      sprite_prefix: SELF_PERSONA_SPRITE_PREFIX,
      is_builtin: true,
      sprites: [],
      emotion_tags: "",
    });
    const companion = (await first.characters.list()).find((character) => character.id !== SELF_PERSONA_ID)!;
    const cast = [persona.name, companion.name];
    await first.templates.saveSession({
      ...initial,
      playerCharacter: persona.name,
      selectedCharacters: cast,
      primaryCharacters: cast,
      system: "TEMPLATE PROMPT WITH THE PERSONA",
      systemManuallyEdited: false,
    });
    const settings = { ...initial, playerCharacter: persona.name, selectedCharacters: cast, primaryCharacters: cast };
    await first.chat.launch({
      templateId: "test-tpl",
      characters: cast,
      primaryCharacters: cast,
      backgroundName: initial.background,
      historyPath: HISTORY,
      playerCharacter: persona.name,
      system: "PROMPT WITH THE PERSONA",
      editorSession: { ...settings, system: "EDITOR PROMPT WITH THE PERSONA", systemManuallyEdited: false },
    });
    await first.chat.launch({
      templateId: "test-tpl",
      characters: cast,
      backgroundName: initial.background,
      historyPath: MANUAL_HISTORY,
      playerCharacter: persona.name,
      system: "WRITTEN BY HAND",
      editorSession: { ...settings, system: "WRITTEN BY HAND", systemManuallyEdited: true },
    });

    await first.characters.delete(persona.name, persona.id);

    const second = createStandalonePlatform({ target: "toy" });
    expect((await second.characters.list()).some((character) => character.id === SELF_PERSONA_ID)).toBe(false);
    expect(await second.templates.getSession()).toMatchObject({
      playerCharacter: "",
      selectedCharacters: [companion.name],
      primaryCharacters: [companion.name],
    });
    expect((await second.templates.getSession())?.system).not.toContain("TEMPLATE PROMPT WITH THE PERSONA");

    const resumed = await second.chat.prepareConversation(HISTORY);
    expect(resumed.characters).toEqual([companion.name]);
    expect(resumed.primaryCharacters).toEqual([companion.name]);
    expect(resumed.playerCharacter).toBeFalsy();
    expect(resumed.system).toBeFalsy();
    expect(resumed.editorSession).toMatchObject({
      playerCharacter: "",
      selectedCharacters: [companion.name],
      primaryCharacters: [companion.name],
    });
    expect(resumed.editorSession?.system).toBeFalsy();

    const byHand = await second.chat.prepareConversation(MANUAL_HISTORY);
    expect(byHand.characters).toEqual([companion.name]);
    expect(byHand.playerCharacter).toBeFalsy();
    expect(byHand.system).toBe("WRITTEN BY HAND");

    const store = new StandaloneSessionStore();
    await store.hydrate();
    for (const path of [HISTORY, MANUAL_HISTORY]) {
      const kept = store.getSessionByHistoryPath(path)!;
      expect(kept.characters).toEqual([companion.name]);
      expect(kept.primaryCharacters).toEqual([companion.name]);
    }
    for (const summary of await second.chat.listConversations()) {
      expect(summary.characters).not.toContain(persona.name);
    }
  });
});
