import { expect, type Page } from "@playwright/test";

/**
 * The real chat stage with a history of 130 messages and a replay driven by the page itself: no voice
 * provider is contacted, and `window.REPLAY_CUJ` records what the app asked for.
 */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body><div id="root"></div><script type="module">
      import RefreshRuntime from "/@react-refresh";
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const { createBrowserPreviewPlatform } = await import("/src/shared/platform/browserPreviewPlatform.ts");
      const platform = createBrowserPreviewPlatform();
      const base = await platform.chat.getSnapshot();
      const entries = Array.from({ length: 130 }, (_, index) => ({
        id: "history-" + index, key: "key-" + index, role: "assistant", position: index + 1,
        text: "Mio: " + (index === 17 ? "start mark" : index === 21 ? "end mark" : "line " + index),
        body: index === 17 ? "start mark" : index === 21 ? "end mark" : "line " + index,
        speaker: "Mio", voiceUrls: [], voiceSource: "", voiceLabel: "Mio · test", canGenerate: true, frame: null,
      }));
      const snapshot = { ...base, sessionId: "replay-cuj", status: "idle", historyEntries: entries,
        options: [], inputDraft: "draft kept", dialogText: "live dialogue", bgmPath: "", audioCommands: [] };
      Object.assign(entries[16], {
        role: "user", revertUserIndex: 4, speaker: "You",
        body: "line 16, can you say hello?", text: "You: line 16, can you say hello?",
      });
      Object.assign(entries[19], { role: "options", speaker: "选项", text: "选项: Left / Right", body: "Left / Right", options: ["Left", "Right"], selectedIndex: 1, canGenerate: false });
      entries[18].voiceId = "voice-18";
      const fixture = { held: false, commands: [], controls: [], started: null, cancelled: false, requests: [], resolvers: {} };
      window.REPLAY_CUJ = fixture;
      let listener, seq = 0, selected = [], progress, timer, epoch = 0;
      const emit = event => { snapshot.eventSeq = ++seq; listener?.({ ...event, seq, v: 1, ts: Date.now() }); };
      const state = () => emit({ type: "replay.state", replay: { ...progress } });
      const schedule = () => {
        clearTimeout(timer);
        if (fixture.held || progress.paused || progress.waiting || fixture.cancelled) return;
        if (progress.input?.phase === "typing") {
          timer = setTimeout(() => {
            const entry = selected[progress.index];
            progress.input = { ...progress.input, phase: "submitting" };
            state();
            emit({ type: "dialog.end", speaker: entry.speaker, color: "", isSystem: false, animate: false, fullHtml: "<p>" + entry.body + "</p>" });
            schedule();
          }, progress.input.durationMs + 220);
          return;
        }
        timer = setTimeout(() => {
          progress.input = undefined;
          if (progress.index === selected.length - 1) {
            progress.ended = true; progress.paused = true; state();
          } else { progress.index++; show(); }
        }, progress.input?.phase === "submitting" ? 2400 : 1000);
      };
      const show = () => {
        const entry = selected[progress.index];
        progress.input = entry.role === "user" ? { phase: "typing", text: entry.body, durationMs: 1500, epoch: ++epoch } : undefined;
        state();
        const sprites = entry.role === "assistant" && !entry.frame ? [{
          id: "Mio", label: "Mio", path: new URL("/chat-empty-catgirl.png", location.origin).href,
          avatarType: "static", modelUrl: "", slot: 0,
        }] : [];
        emit({ type: "presentation.restore", presentation: { options: [], backgroundPath: "", cgPath: "", sprites, stats: [] } });
        if (entry.role !== "user") emit({ type: "dialog.end", speaker: entry.speaker, color: "", isSystem: false, animate: !progress.paused, fullHtml: "<p>" + entry.body + "</p>" });
        if (entry.options) emit({ type: "options.show", options: entry.options, selectedIndex: entry.selectedIndex });
        if (fixture.recordingAudio) {
          emit({ type: "bgm.change", url: fixture.recordingAudio.bgm });
          emit({ type: "tts.play", url: fixture.recordingAudio.voice, playbackId: "recorded-voice", characterName: "Mio", volume: 0.6 });
          emit({ type: "effect.play", url: fixture.recordingAudio.effect });
        }
        schedule();
      };
      platform.chat.getSnapshot = async () => structuredClone(snapshot);
      platform.chat.subscribeEvents = next => { listener = next; return () => { if (listener === next) listener = null; }; };
      platform.chat.getHistory = async () => structuredClone(entries);
      platform.chat.prepareReplay = async () => ({ id: "replay-plan", sessionId: "replay-cuj", historyCount: entries.length,
        branchId: "main", branchLabel: "", entries: structuredClone(entries) });
      platform.chat.startReplay = async (id, startKey, endKey, generate) => {
        fixture.started = { id, startKey, endKey, generate }; fixture.cancelled = false;
        selected = entries.slice(entries.findIndex(entry => entry.key === startKey), entries.findIndex(entry => entry.key === endKey) + 1);
        progress = { id, index: 0, total: selected.length, paused: false, ended: false, waiting: generate, error: "" };
        if (generate) {
          fixture.requests.push(selected[0].key);
          fixture.resolvers[selected[0].key] = () => { if (fixture.cancelled) return; progress.waiting = false; state(); schedule(); };
        }
        show();
      };
      platform.chat.generateReplayVoice = async (id, key) => {
        fixture.requests.push(key);
        return new Promise(resolve => { fixture.resolvers[key] = resolve; });
      };
      platform.chat.controlReplay = async (id, control) => {
        fixture.controls.push(control);
        if (control.action === "pause") progress.paused = true;
        if (control.action === "play") progress.paused = false;
        if (control.action === "seek") { progress.index = control.index; progress.paused = !control.playing; progress.ended = false; show(); return; }
        if (control.action === "skip-voice") { progress.waiting = false; }
        state(); schedule();
      };
      platform.chat.cancelReplay = async () => {
        fixture.cancelled = true; clearTimeout(timer);
        if (progress) {
          emit({ type: "presentation.restore", presentation: { characterName: "Mio", dialogHtml: "", dialogText: "live dialogue", options: [] } });
          emit({ type: "replay.state", replay: null });
        }
      };
      platform.chat.command = async command => { fixture.commands.push(command); return structuredClone(snapshot); };
      window.__SHINSEKAI_IPC__ = platform;
      await import("/src/main.tsx");
</script></body></html>`;

export async function openReplayStage(page: Page) {
  await page.route("**/replay-cuj*", (route) => route.fulfill({ body: PAGE, contentType: "text/html; charset=utf-8" }));
  await page.goto("/replay-cuj#/chat-stage");
  await expect(page.getByRole("textbox", { name: "输入对白" })).toHaveValue("draft kept", { timeout: 60_000 });
}

/** On the phone the button stands under the input; in a wide window the toolbar shows itself on hover. */
export async function openHistory(page: Page) {
  if (page.viewportSize()!.width <= 760) {
    await page.getByRole("button", { name: "历史", exact: true }).tap();
  } else {
    await page.locator(".dialog-toolbar-layer").hover();
    await page.getByRole("button", { name: "打开历史", exact: true }).click();
  }
  return page.getByRole("dialog", { name: "对话历史记录" });
}

/** Opens the history and turns on picking messages for a replay, a copy, a picture or a video. */
export async function openMessagePicker(page: Page) {
  const history = await openHistory(page);
  await history.getByRole("button", { name: "回放/分享", exact: true }).click();
  return history;
}

/** A replay goes on by itself every second. Held, it stays on its line until the test lets it go. */
export async function holdReplay(page: Page, held: boolean) {
  await page.evaluate((value) => {
    (window as any).REPLAY_CUJ.held = value;
  }, held);
}
