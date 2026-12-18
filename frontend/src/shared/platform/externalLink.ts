/**
 * Thrown by `openExternal` when the link could not be opened outside the app
 * (an older Android APK); the URL has been copied to the clipboard when possible.
 */
export class ExternalLinkUnsupportedError extends Error {
  constructor(readonly url: string) {
    super("external links cannot be opened from this app version");
    this.name = "ExternalLinkUnsupportedError";
  }
}
