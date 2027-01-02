# User journeys (CUJ)

Playwright tests that go through the app the way a user does. The real app runs in the browser on
in-memory preview data: no Python side is started and nothing contacts an AI or voice provider. The only
outside address the app itself asks for is GitHub, for the star count in the sidebar.

## Run

The tests use Microsoft Edge and a dev server that is already running. In `frontend/`:

```bash
pnpm dev --host 127.0.0.1 --port 5174
pnpm test:cuj                                   # all of them
pnpm test:cuj chat-stage.spec.ts                # one file
pnpm test:cuj chat-stage.spec.ts --repeat-each=3
```

`PLAYWRIGHT_BASE_URL` points the tests at another address. Tests against a real Python bridge are in
`e2e/functionality.spec.ts` and `e2e/live-chat.spec.ts`; run them with `pnpm test:functional`.

## Files

First start and settings:

- `onboarding.spec.ts`: the guide from the first start to the first chat, on a wide screen and on the phone.
- `api-configuration.spec.ts`: AI services: choosing providers and models, downloading a voice bundle, saving.
- `system-settings.spec.ts`: program settings: the theme colour, tried out or saved, and other fields.
- `appearance.spec.ts`: light, dusk and dark, picked by hand or left to the device or the clock.
- `settings-fields.spec.ts`: the model list as a field, and a plugin's settings page in the app's language.
- `plugin-management.spec.ts`: installing, setting up, switching off and removing plugins, MCP, and the app update.

Characters, backgrounds and effects:

- `character-management.spec.ts`: characters on a wide screen: text, sprites, voice lines, packages, deleting.
- `character-mobile.spec.ts`: the same on the phone, one screen at a time.
- `character-talk.spec.ts`: the small window for a quick word with a character, and the jobs it starts.
- `background-management.spec.ts`: groups of pictures and music: adding, tagging, packages, deleting.
- `effect-management.spec.ts`: effect schemes: files, prompts, sounds, packages, deleting.
- `asset-rename.spec.ts`: a new name for a background or effect that is saved only after the page was left and opened again.

Starting a chat and the stage:

- `template-launch-chat.spec.ts`: writing a system prompt, starting a chat on a wide screen, going on with the last one.
- `story-editor.spec.ts`: editing a story graph and reviewing a proposed change, at three widths.
- `chat-stage.spec.ts`: choices, typed lines, history, voice input and stage themes.
- `chat-stage-toolbar.spec.ts`: the dialogue toolbar at every window width, and the one menu while there are choices.
- `chat-theme-regressions.spec.ts`: how themes style the buttons and the dialogue box.
- `chat-replay.spec.ts`: picking messages, replaying them, and going back to the history as it was left.
- `chat-replay-video.spec.ts`: recording a replay as a video with its sound.

On the phone:

- `mobile-navigation.spec.ts`: the four tabs, the settings hub and the back key.
- `mobile-chat-setup.spec.ts`: the list of chats, and new ordinary, novel and story chats.
- `mobile-stage-controls.spec.ts`: talking on the stage, its drawer and the back key.
- `mobile-usage.spec.ts`: tokens, cost and balances.
- `mobile-chat-lifecycle.spec.ts`: a chat opened on the phone by QR code and ended on the computer.
- `pc-connection.spec.ts`: the phone app connecting to a computer. The computer is made up.

The assistant and the tools:

- `agent-chat.spec.ts`: assistant sessions, their drafts, and reading an answer with the phone on its side.
- `agent-activity.spec.ts`: the steps of a running job, still there after the assistant was closed.
- `tools-workflows.spec.ts`: generating and cropping sprites, and removing their backgrounds.
- `music-cover.spec.ts`: the settings and a run of the music cover pipeline.

Across the app:

- `error-recovery.spec.ts`: what is kept and what can be tried again when loading, saving, installing or sending fails.
- `live-bridge.spec.ts`: what the app sends to a bridge over HTTP. A stand-in answers for the Python side.
- `responsive-visual.spec.ts`: every screen fits, with no control cut off or covered, at the sizes of phones and small windows.

## Shared parts

- `controlledApp.ts` opens the app and can hold one of its calls or let it fail once.
- `replayStage.ts` opens a stage with a long history and a replay the test can hold.
- `phoneStage.ts` finds the parts of the phone's stage.
- `helpers.ts` collects the errors of a page.
