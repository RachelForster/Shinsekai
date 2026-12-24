import type { Character } from "../../slices/characterTypes";
import type { SystemConfig } from "../../slices/configTypes";
import type { Background, TemplateLaunchSession } from "../../slices/workspaceTypes";
import { refreshTemplateSessionSystem } from "./selfPersonaMigration";
import type { StandaloneSessionRecord } from "./sessionStore";

const fold = (value: string | undefined) => (value ?? "").trim().toLowerCase();

function take<Key extends string>(owner: Partial<Record<Key, string[]>>, key: Key, gone: string): boolean {
  const names = owner[key];
  if (!names) return false;
  const next = names.filter((name) => fold(name) !== gone);
  if (next.length === names.length) return false;
  owner[key] = next;
  return true;
}

function clearPlayer(owner: { playerCharacter?: string }, gone: string): boolean {
  if (!owner.playerCharacter || fold(owner.playerCharacter) !== gone) return false;
  owner.playerCharacter = "";
  return true;
}

function takeFromEditor(session: TemplateLaunchSession, gone: string): boolean {
  const changes = [
    clearPlayer(session, gone),
    take(session, "selectedCharacters", gone),
    take(session, "primaryCharacters", gone),
  ];
  return changes.some(Boolean);
}

export interface StandaloneDeleteCascadeInput {
  name: string;
  characters: Character[];
  backgrounds: Background[];
  systemConfig: SystemConfig;
  templateSession: TemplateLaunchSession | null;
  sessions: StandaloneSessionRecord[];
}

/**
 * Takes a deleted character out of the template being edited and of every saved conversation, the settings
 * kept inside each included. Nothing may hand the name back to a chat that is continued later.
 */
export function cascadeStandaloneCharacterDelete(input: StandaloneDeleteCascadeInput): {
  templateSessionChanged: boolean;
  updatedSessions: StandaloneSessionRecord[];
} {
  const gone = fold(input.name);
  if (!gone) return { templateSessionChanged: false, updatedSessions: [] };

  const template = input.templateSession;
  const templateSessionChanged = Boolean(template && takeFromEditor(template, gone));
  if (template && templateSessionChanged && !template.systemManuallyEdited && (template.system ?? "").trim()) {
    // The prompt described the deleted character: write it again, or drop it when nobody is left to describe.
    if (template.selectedCharacters.length) refreshTemplateSessionSystem(template, input);
    else template.system = "";
  }

  const updatedSessions: StandaloneSessionRecord[] = [];
  for (const record of input.sessions) {
    const next: StandaloneSessionRecord = structuredClone(record);
    const payload = next.payload;
    const editor = payload.editorSession;
    const changes = [
      take(next, "characters", gone),
      take(next, "primaryCharacters", gone),
      take(payload, "characters", gone),
      take(payload, "primaryCharacters", gone),
      clearPlayer(payload, gone),
      editor ? takeFromEditor(editor, gone) : false,
    ];
    if (!changes.some(Boolean)) continue;
    // As after a rename: the prompt is written again on the next start, unless a story or the user owns it.
    if (!payload.storyPath && !editor?.systemManuallyEdited) {
      if (payload.system) payload.system = "";
      if (editor?.system) editor.system = "";
    }
    updatedSessions.push(next);
  }

  return { templateSessionChanged, updatedSessions };
}
