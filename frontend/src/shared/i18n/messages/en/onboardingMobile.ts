/** The guide's wording on the phone, where the pages have other names than in the sidebar. */
export const onboardingMobileEnMessages = {
  // English in every language, so it can be found by someone who cannot read the current one.
  "onboarding.mobile.language": "Language",
  "onboarding.mobile.skip": "Skip",
  "onboarding.mobile.finish": "Start chatting",
  "onboarding.mobile.backToSummary": "Back to the list",
  "onboarding.mobile.api.title": "Connect an AI service",
  "onboarding.mobile.api.description":
    "Characters talk through an AI model, so connect one first. Your entries are saved automatically.",
  "onboarding.mobile.api.sectionBody": "Enter an API key to list the models you can use, then tap “Test connection”.",
  "onboarding.mobile.plugins.description": "You can chat without plugins, so feel free to go on.",
  "onboarding.mobile.plugins.more": "Find more under Settings → Plugins → Discover.",
  "onboarding.mobile.characters.title": "Add a character",
  "onboarding.mobile.characters.description": "Import a ready-made character or create your own.",
  "onboarding.mobile.characters.missingWarning":
    "You have no characters yet, so there will be no one to chat with. Skip this step?",
  "onboarding.mobile.characters.createBody":
    "To make one from scratch, use the Characters tab. The built-in Self persona is you, not someone to chat with.",
  "onboarding.mobile.characters.create": "Create a character",
  "onboarding.mobile.backgrounds.title": "Add a background",
  "onboarding.mobile.backgrounds.description": "Optional. You can also import one later under Assets.",
  "onboarding.mobile.complete.readyTitle": "All set",
  "onboarding.mobile.complete.readyBody": "In Chats, tap “New chat” and choose a character to begin.",
  "onboarding.mobile.complete.pendingTitle": "{count} left before you can chat",
  "onboarding.mobile.complete.pendingBody":
    "Tap an unfinished item to complete it. You can reopen this guide from Settings.",
  "onboarding.mobile.complete.pluginsNone": "No recommended plugins installed",
  "onboarding.mobile.complete.backgroundsNone": "No backgrounds imported",
} as const satisfies Record<string, string>;
