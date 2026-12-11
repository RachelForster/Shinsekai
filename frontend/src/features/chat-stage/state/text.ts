import { DIALOG_SPEAKER_NARRATION_ALIASES, LEGACY_DEFAULT_USER_SPEAKER } from "../../../shared/constants";
import { translateRuntimeMessage } from "../../../shared/i18n";
import type { ChatRuntimeStatus, PlayerPortrait } from "../../../shared/platform/types";
import { parseHtmlFragment, stripHtmlFallback } from "../htmlFragment";
import { isLegacySystemSnapshotText } from "./legacySnapshotCompat";
import type { ChatStageState } from "./types";

export const defaultUserDialogSpeaker = LEGACY_DEFAULT_USER_SPEAKER;

export function playerPortraitForDialog(
  portrait: PlayerPortrait | null | undefined,
  speaker: string | undefined,
  text: string,
) {
  if (!portrait?.url) return null;
  const compact = (value: string) => value.replace(/\s+/gu, "");
  const name = compact(portrait.characterName);
  const currentSpeaker = compact(speaker ?? "");
  const narration = (DIALOG_SPEAKER_NARRATION_ALIASES as readonly string[]).includes(currentSpeaker.toUpperCase());
  return name && (currentSpeaker === name || (narration && compact(text).includes(name))) ? portrait : null;
}

const blockTextTags = new Set(["div", "li", "p"]);

function collapseExcessBlankLines(value: string) {
  const lines = value.split(/\n/u);
  const out: string[] = [];
  let blankCount = 0;
  for (const line of lines) {
    if (!line.trim()) {
      blankCount += 1;
      if (blankCount <= 2) {
        out.push("");
      }
      continue;
    }
    blankCount = 0;
    out.push(line);
  }
  return out.join("\n");
}

function appendNodeText(node: Node, chunks: string[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    chunks.push(node.textContent ?? "");
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return;
  }
  const tagName = (node as Element).tagName.toLowerCase();
  if (tagName === "br") {
    chunks.push("\n");
    return;
  }
  node.childNodes.forEach((child) => appendNodeText(child, chunks));
  if (blockTextTags.has(tagName)) {
    chunks.push("\n");
  }
}

export function htmlToText(value: string) {
  const fragment = parseHtmlFragment(value);
  if (!fragment) {
    return collapseExcessBlankLines(stripHtmlFallback(value)).trim();
  }
  const chunks: string[] = [];
  fragment.childNodes.forEach((node) => appendNodeText(node, chunks));
  return collapseExcessBlankLines(chunks.join("")).trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizedUserDisplayName(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === defaultUserDialogSpeaker) {
    return translateRuntimeMessage("ops.chatStage.defaultUserSpeaker");
  }
  return trimmed;
}

export function normalizeTokenUsageText(value: string | undefined, status: ChatRuntimeStatus) {
  const text = value?.trim();
  if (!text || text === status) {
    return undefined;
  }
  if (/^(idle|listening|paused|generating|streaming|speaking|error)$/i.test(text)) {
    return undefined;
  }
  return text;
}

export function systemPromptTextFromState(
  state: ChatStageState,
  dialogText: string,
  resolvedStructuredDialog?: string,
) {
  if (state.error) {
    return state.error;
  }
  const statusMessage = state.statusMessage?.trim();
  if (statusMessage && !state.characterName?.trim()) {
    return resolvedStructuredDialog?.trim() || statusMessage;
  }
  if (
    !state.characterName?.trim() &&
    state.dialogHtml === undefined &&
    (state.isSystemDialog || Boolean(resolvedStructuredDialog?.trim()) || isLegacySystemSnapshotText(dialogText))
  ) {
    return (resolvedStructuredDialog ?? dialogText).trim();
  }
  return undefined;
}

function userDialogPrefixPattern(userDisplayName: string) {
  const names = [defaultUserDialogSpeaker, userDisplayName]
    .map((name) => name.trim())
    .filter(Boolean)
    .filter((name, index, list) => list.indexOf(name) === index)
    .map(escapeRegExp);
  return new RegExp(`^\\s*(?:${names.join("|")})\\s*[：:]\\s*`);
}

export function normalizeDialogView(
  characterName: string | undefined,
  dialogText: string,
  dialogHtml: string | undefined,
  userDisplayName: string,
) {
  const normalizedName = characterName?.trim();
  const userName = normalizedUserDisplayName(userDisplayName);
  const prefixPattern = userDialogPrefixPattern(userName);
  if (normalizedName === defaultUserDialogSpeaker || normalizedName === userName) {
    return {
      characterName: userName,
      dialogHtml,
      dialogText: dialogText.replace(prefixPattern, ""),
    };
  }
  if (!normalizedName && dialogHtml === undefined && prefixPattern.test(dialogText)) {
    return {
      characterName: userName,
      dialogHtml,
      dialogText: dialogText.replace(prefixPattern, ""),
    };
  }
  return {
    characterName,
    dialogHtml,
    dialogText,
  };
}
