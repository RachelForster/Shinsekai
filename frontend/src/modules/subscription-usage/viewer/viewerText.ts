import { subscriptionEnMessages } from "../../../shared/i18n/messages/en/subscription";
import { subscriptionJaMessages } from "../../../shared/i18n/messages/ja/subscription";
import { subscriptionZhCNMessages } from "../../../shared/i18n/messages/zh_CN/subscription";

type ViewerKey = keyof typeof subscriptionZhCNMessages;

const locale = window.navigator.language;
const messages: Readonly<Record<string, string>> = /^zh/i.test(locale)
  ? subscriptionZhCNMessages
  : /^ja/i.test(locale)
    ? subscriptionJaMessages
    : subscriptionEnMessages;

export const viewerLocale = locale;

/** The window follows the language of the browser it runs in. */
export function viewerText(key: ViewerKey, values: Record<string, string | number> = {}): string {
  return messages[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
}

export function installErrorText(error: string): string {
  const key = `subscription.install.error.${error}`;
  return messages[key] ?? messages["subscription.install.error.failed"];
}
