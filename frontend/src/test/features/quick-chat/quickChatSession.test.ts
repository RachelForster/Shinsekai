import { describe, expect, it } from "vitest";

import { planQuickChat, type QuickChatSources } from "../../../features/quick-chat/quickChatSession";
import { TRANSPARENT_BACKGROUND_NAME } from "../../../shared/constants";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { Character, TemplateLaunchSession } from "../../../shared/platform/types";

const person = (name: string, groups: string[] = []): Character => ({
  ...structuredClone(sampleConfig.characters[0]),
  id: name,
  name,
  sprites: groups.map((group) => ({ group, path: `${name}/${group}.png` })),
});

const sources = (changes: Partial<QuickChatSources> = {}): QuickChatSources => ({
  appConfig: structuredClone(sampleConfig),
  backgroundNames: ["Room"],
  characterName: "Alice",
  characters: [person("Alice", ["Default", "Winter"]), person("Bob"), person("Me")],
  defaultName: "New",
  defaultScenario: "They meet.",
  dialogFormats: undefined,
  lastSession: null,
  mobileAccessEnabled: false,
  templates: [],
  ...changes,
});

/** What an earlier chat leaves behind, made the way a quick chat makes it. */
function earlier(changes: Partial<TemplateLaunchSession> = {}, from: Partial<QuickChatSources> = {}) {
  const { session } = planQuickChat(sources(from)).complete({ ...emptyResult, system: "Generated for the last cast" });
  return { ...session, ...changes };
}

const emptyResult = { scenario: "", system: "" } as Parameters<ReturnType<typeof planQuickChat>["complete"]>[0] &
  object;

describe("planning a quick chat", () => {
  it("needs nothing but a character when nobody has chatted yet", () => {
    const plan = planQuickChat(sources());
    expect(plan.generateInput?.characters).toEqual(["Alice"]);
    const { session, template } = plan.complete({ ...emptyResult, system: "You are Alice" });
    expect(session).toMatchObject({
      background: TRANSPARENT_BACKGROUND_NAME,
      enableMobileAccess: false,
      historyPath: "",
      mediaSelectionMode: "indexed",
      selectedCharacters: ["Alice"],
      system: "You are Alice",
    });
    expect(template.system).toBe("You are Alice");
  });

  it("follows the options of the last chat, and leaves its history alone", () => {
    const lastSession = earlier({
      background: "Room",
      historyPath: "/saved/last",
      useNarration: false,
    });
    const { session } = planQuickChat(sources({ lastSession, mobileAccessEnabled: true })).complete(emptyResult);
    expect(session).toMatchObject({
      background: "Room",
      enableMobileAccess: true,
      historyPath: "",
      useNarration: false,
    });
  });

  it("speaks the language set in the settings, whatever the last chat was made with", () => {
    const appConfig = structuredClone(sampleConfig);
    appConfig.system_config.voice_language = "zh";
    const lastSession = earlier({ voiceLanguage: "en" });
    const speaks = (changes: Partial<QuickChatSources>) => {
      const plan = planQuickChat(sources({ lastSession, ...changes }));
      return [plan.generateInput?.voiceLanguage, plan.complete(emptyResult).session.voiceLanguage];
    };
    expect(speaks({ appConfig })).toEqual(["zh", "zh"]);
    expect(speaks({ appConfig: undefined })).toEqual(["en", "en"]);
    expect(speaks({ appConfig: undefined, lastSession: null })).toEqual(["ja", "ja"]);
  });

  it("goes back to a transparent stage when the last background is gone", () => {
    const lastSession = earlier({ background: "Demolished" });
    expect(planQuickChat(sources({ lastSession })).complete(emptyResult).session.background).toBe(
      TRANSPARENT_BACKGROUND_NAME,
    );
  });

  it("does not bring another cast's scenario or prompt along", () => {
    const lastSession = earlier(
      { baseScenario: "Bob owes money.", scenario: "Bob owes money.", system: "By hand", systemManuallyEdited: true },
      { characterName: "Bob" },
    );
    const plan = planQuickChat(sources({ lastSession }));
    expect(plan.generateInput?.characters).toEqual(["Alice"]);
    expect(JSON.stringify(plan.generateInput)).not.toContain("Bob owes money.");
    expect(plan.complete({ ...emptyResult, system: "Fresh" }).session.system).toBe("Fresh");
  });

  it("keeps a prompt written by hand for the same character", () => {
    const lastSession = earlier({ system: "By hand", systemManuallyEdited: true });
    const plan = planQuickChat(sources({ lastSession }));
    expect(plan.generateInput).toBeNull();
    expect(plan.complete().session).toMatchObject({ system: "By hand", systemManuallyEdited: true });
  });

  it.each([
    ["the remembered player", "Me", ["Alice", "Me"], "Me"],
    ["nobody when the player is the one being talked to", "Alice", ["Alice"], ""],
    ["nobody when the player no longer exists", "Ghost", ["Alice"], ""],
    ["nobody when that was the last choice", "", ["Alice"], ""],
  ])("plays as %s", (_name, rememberedPlayer, cast, player) => {
    const plan = planQuickChat(sources({ rememberedPlayer }));
    expect(plan.generateInput?.characters).toEqual(cast);
    expect(plan.complete(emptyResult).session.playerCharacter ?? "").toBe(player);
  });

  it("keeps an outfit only while the character still has it", () => {
    const wearing = (outfit: string) =>
      planQuickChat(sources({ lastSession: earlier({ initialOutfits: { Alice: outfit, Bob: "Suit" } }) })).complete(
        emptyResult,
      ).session.initialOutfits;
    expect(wearing("Winter")).toEqual({ Alice: "Winter" });
    expect(wearing("Lost") ?? {}).toEqual({});
  });
});
