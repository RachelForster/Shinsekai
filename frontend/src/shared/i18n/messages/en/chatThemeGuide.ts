// The theme development guide (customizer page): long-form prose, one entry per paragraph.
export const chatThemeGuideEnMessages = {
  "chat.theme.guide.s01.title": "Who this is for",
  "chat.theme.guide.s01.intro":
    "Anyone making or changing a chat UI theme. A theme is a set of values; the app never carries code for one particular theme.",
  "chat.theme.guide.s02.title": "What a theme is made of",
  "chat.theme.guide.s02.intro": "Each theme is a folder at data/chat_ui_themes/<theme id>/:",
  "chat.theme.guide.s02.item1":
    "theme.json: every setting. Required: schema (always 1), id, name (zh_CN / en / ja), tokens. Recommended: author, version, description, preview.",
  "chat.theme.guide.s02.item2":
    "Assets: frame art, decorations, fonts, sounds and the preview image sit in the same folder and are referenced by relative file name.",
  "chat.theme.guide.s02.item3":
    "The id uses lowercase letters, digits, underscores and hyphens, up to 64 characters, and matches the folder name.",
  "chat.theme.guide.s03.title": "The token blocks",
  "chat.theme.guide.s03.intro": "Each block covers one part of the UI; fields you leave out keep the app defaults:",
  "chat.theme.guide.s03.item1": "global: themeColor, surfaceColor (base of panels), fontFamily, scrimOpacity.",
  "chat.theme.guide.s03.item2":
    "dialog / name / options / input: background, border, radius, shadow, text, size and position of the dialog box, name tag, choices and input bar.",
  "chat.theme.guide.s03.item3":
    "toolbar / send / typewriter: toolbar placement and reveal, send button, typing speed and sound.",
  "chat.theme.guide.s03.item4":
    "topTools: the top-right connection pill. status: the status pills, with a colour per kind, flowing light (flow) and the wording of the state line (wording).",
  "chat.theme.guide.s03.item5":
    "panel: every window opened from the stage (menus, history, settings, tokens, task and stat cards): background, border, corners, title bar, buttons.",
  "chat.theme.guide.s03.item6": "tiers: per-size overrides, see the next section.",
  "chat.theme.guide.s04.title": "Size tiers",
  "chat.theme.guide.s04.intro":
    "The stage has five tiers; a theme may override values for one tier under tokens.tiers, writing only what differs:",
  "chat.theme.guide.s04.item1":
    "roomy: at least 1280×760. standard: at least 960×560. compact: at least 720×430. tiny: smaller. phone: narrow portrait screens.",
  "chat.theme.guide.s04.item2":
    'Picking a tier in the editor moves the live preview to that tier; "All" edits the base values.',
  "chat.theme.guide.s04.item3": "Check every tier, and check phone on its own.",
  "chat.theme.guide.s05.title": "Design standard: Starglass is the reference",
  "chat.theme.guide.s05.intro":
    "The next sections are the current visual and interaction standard, modelled on Starglass (gemini-hydrogen-starglass). A new theme may change colours and decoration, but keeps this structure and behaviour.",
  "chat.theme.guide.s06.title": "Visual: colour",
  "chat.theme.guide.s06.item1":
    "One accent (themeColor, #7B8CFF in Starglass) and one surface colour (surfaceColor, #10143A). Every other colour derives from these two.",
  "chat.theme.guide.s06.item2":
    "Dialog, input bar and toolbar tab share one glass gradient, blue to violet, at 0.6–0.75 opacity. Text is near-white (#F4F7FF) with a light dark shadow.",
  "chat.theme.guide.s06.item3":
    "The accent is for three things only: the send button, pressed toolbar buttons and the selected choice. Gold (#E8C97A) is a highlight, never a fill.",
  "chat.theme.guide.s06.item4":
    "Switches, sliders, checkboxes and emphasised panel text follow the theme colour. The app's default pink or warm brown must not show.",
  "chat.theme.guide.s06.item5":
    "Each kind of status has its colour: plain follows the accent, voice pale violet, media violet, tool blue, system gold, error pink. Errors are tinted gently, not alarm red.",
  "chat.theme.guide.s07.title": "Visual: glass and the one-piece dock",
  "chat.theme.guide.s07.item1":
    "The dialog rests on the input bar at the same width; together they are one dock. Both use the same horizontal gradient so the colours match on each side of the seam.",
  "chat.theme.guide.s07.item2":
    "Nothing marks the seam: no border, highlight, divider or gap. Both parts use the same backdrop blur (16px).",
  "chat.theme.guide.s07.item3":
    "Only corners that touch nothing are rounded: the dialog's top left, the name tag, the top of the toolbar tab, the bottom of the input bar. Corners that meet are square.",
  "chat.theme.guide.s07.item4":
    "Panels (history, settings, export, phone pages) are dark opaque glass with a light accent border and a faint accent glow. Nothing dims or blurs the stage behind them.",
  "chat.theme.guide.s07.item5":
    "Keep the dock low: a standard dialog is about 118px tall, leaving the sprite most of the stage.",
  "chat.theme.guide.s08.title": "Visual: decoration and motion",
  "chat.theme.guide.s08.item1":
    "Decoration (star flowers, vines, petals, meteors) is drawn under the dialog text. In the dock it is one canvas over dialog and input bar, so anything that moves crosses the seam instead of being cut at it.",
  "chat.theme.guide.s08.item2":
    "Decoration assets are 900×130 SVGs with preserveAspectRatio slice; the animation lives in the SVG.",
  "chat.theme.guide.s08.item3":
    "Flow light, character wording and the per-state signs are theme switches (status.flow, status.wording), off by default.",
  "chat.theme.guide.s08.item4":
    "All motion stops under reduced motion. Keep it light: eased cycles of 1–3 seconds, no flashing, nothing that competes with the dialogue.",
  "chat.theme.guide.s09.title": "Interaction: desktop toolbar",
  "chat.theme.guide.s09.item1":
    "The toolbar is a tab on the right of the dialog's top edge, as tall as the name tag, shown when the pointer is over the dock (reveal: hover).",
  "chat.theme.guide.s09.item2":
    "Fixed display order with per-control priority: lock, history, auto, outfit, retry, chat settings and appearance settings carry higher priority; voice, screen share, video call, close and plugin actions fold first.",
  "chat.theme.guide.s09.item3":
    "The toolbar automatically measures available width and checks for overlap with neighboring elements like the nameplate: everything stays expanded when it fits, lower-priority controls progressively move into the “more” menu when space tightens, and icon-only mode kicks in only when very narrow.",
  "chat.theme.guide.s09.item4":
    "While choices are shown everything folds into one “more” button resting on the right of the input bar's top edge.",
  "chat.theme.guide.s09.item5":
    "Buttons that stay pressed (lock, auto, screen share, video call, an open panel) must clearly light up: accent gradient fill, bright rim, a bright bar along the bottom. The preview and the live window must look the same.",
  "chat.theme.guide.s09.item6": "The lock button has no extra outline.",
  "chat.theme.guide.s10.title": "Interaction: input bar and dialog",
  "chat.theme.guide.s10.item1":
    "The field starts as one line, as tall as the buttons, and grows with the text up to three lines, then scrolls. It shrinks again when text is deleted.",
  "chat.theme.guide.s10.item2":
    "The dialog grows upwards with the reply up to six lines, then scrolls. The input bar does not move.",
  "chat.theme.guide.s10.item3": "Enter sends, Shift+Enter breaks the line, Arrow Up recalls the previous message.",
  "chat.theme.guide.s10.item4": "Attachments are a row of chips above the field, each removable.",
  "chat.theme.guide.s11.title": "Interaction: phone",
  "chat.theme.guide.s11.item1":
    "Two rows at the bottom: the field and send on the first; six evenly spaced icons always on the second: voice, picture, camera, history, auto, more.",
  "chat.theme.guide.s11.item2":
    "Each icon is a touch target at least 44px tall with a 24px icon and no label. Active ones (voice, auto) are highlighted in the accent.",
  "chat.theme.guide.s11.item3":
    "“More” opens a full page: outfit, file, retry, chat settings, appearance settings, screen share, video call, close.",
  "chat.theme.guide.s11.item4":
    "On a phone every panel opened from the stage is a full page: a title bar with a way back, the whole screen for the content, in the theme's panel colours.",
  "chat.theme.guide.s11.item5":
    "There is no toolbar tab above the dialog on a phone. When the keyboard opens both rows move up with it.",
  "chat.theme.guide.s12.title": "Interaction: status at the top right",
  "chat.theme.guide.s12.item1":
    "The top-right pill and the status rail share one glass style: dark glass, a thin accent border and an accent bar on the right.",
  "chat.theme.guide.s12.item2":
    "There are two wordings. plain is ordinary descriptive text and is the default for every theme. character speaks as the character and is used only when a theme sets status.wording to character.",
  "chat.theme.guide.s12.item3":
    "The character wording is short and warm: idle “I'm right here”, listening “I'm listening”, generating and between lines “Let me think…”, speaking shows a moving sound wave instead of words, paused “Just a moment”, replaying “Looking back”, error “Lost my train of thought”.",
  "chat.theme.guide.s12.item4":
    "With the character wording each state has a small sign: a breathing dot, rings spreading out, three hopping dots, a faded pause, a replay arrow, a gentle error tint.",
  "chat.theme.guide.s13.title": "The preview must match the real thing",
  "chat.theme.guide.s13.item1":
    "The preview renders the same components as the live chat window. Do not give the preview a look of its own; preview-only styles may isolate it from the settings page, never change how the stage looks.",
  "chat.theme.guide.s13.item2":
    "A theme may set a top-level previewText ({language: text}) as its own sample line; without it the built-in line is shown.",
  "chat.theme.guide.s13.item3":
    "What the preview cannot show (real sprites, your own appearance settings on top, the phone keyboard) has to be checked in the packaged app.",
  "chat.theme.guide.s14.title": "Rules",
  "chat.theme.guide.s14.item1":
    "Colours come from the theme: no hard-coded colours in styles. Use variables such as --stage-accent, --stage-glass and --chat-dialog-color; switches, sliders, buttons and panel text follow the theme colour.",
  "chat.theme.guide.s14.item2":
    "Effects belong to a theme: flowing light, character-voiced status wording and decorative motion are theme options that default to off. A theme turns them on in its own theme.json; one theme wanting an effect never changes the others.",
  "chat.theme.guide.s14.item3":
    "Panels do not cover the stage: no dimming and no blur behind a panel opened from the stage.",
  "chat.theme.guide.s14.item4": "Every variable has a default, so the UI is whole when a theme leaves a field out.",
  "chat.theme.guide.s14.item5": "Respect reduced motion: every animation stops when the system asks for less motion.",
  "chat.theme.guide.s14.item6":
    "Text stays readable: enough contrast between dialog text and its background; pair translucent backgrounds with blur.",
  "chat.theme.guide.s14.item7":
    "Safe CSS values only: no external url(), expression or javascript:. The backend validates on save and rejects them.",
  "chat.theme.guide.s15.title": "Adding a new theme field",
  "chat.theme.guide.s15.intro": "Unknown fields are rejected by the backend, so a new field touches all of these:",
  "chat.theme.guide.s15.item1": "Backend validation: schema.py and the matching validator under sdk/chat_ui_theme/.",
  "chat.theme.guide.s15.item2": "Frontend types: frontend/src/shared/theme/chat-theme/types.ts.",
  "chat.theme.guide.s15.item3":
    "Frontend resolving: the resolve*.ts files beside it turn the field into a --chat-* variable.",
  "chat.theme.guide.s15.item4":
    "Styles: read it with var(--chat-xxx, default); use @container style(--chat-xxx: value) to switch a whole block.",
  "chat.theme.guide.s15.item5":
    "Editor: add an input under features/chat-stage/theme/customizer/ with text in all three languages.",
  "chat.theme.guide.s15.item6": "Tests: test/unit/sdk/ for the backend, src/test/shared/theme/ for the frontend.",
  "chat.theme.guide.s16.title": "Before you hand it over",
  "chat.theme.guide.s16.item1":
    "All five tiers and the full-page phone panels were checked; no default pink or warm brown is left.",
  "chat.theme.guide.s16.item2":
    "Dialog, choices, input bar, toolbar, top-right pill, status pills, history and settings panels look like one set.",
  "chat.theme.guide.s16.item3": "Text is readable on a bright background and on a dark one.",
  "chat.theme.guide.s16.item4": "With the theme's effect options off, the UI is still complete.",
  "chat.theme.guide.s16.item5":
    "The theme exports with the JSON button and imports again; the preview image is up to date.",
} satisfies Record<string, string>;
