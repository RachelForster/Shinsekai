(function () {
  "use strict";

  var data = window.__SHINSEKAI_VN__;
  if (!data || !Array.isArray(data.entries) || !data.entries.length) return;

  var storyId = String(data.storyId || "default");
  var L = data.uiLabels || {};
  var SAVES_KEY = "shinsekai_vn:" + storyId + ":saves";
  var SETTINGS_KEY = "shinsekai_vn:" + storyId + ":settings";
  var VIDEO_RE = /\.(?:m4v|mov|mp4|webm)(?:[?#]|$)/i;
  var SLOT_IDS = ["1", "2", "3", "4", "5", "6"];
  var NARR_SPEAKERS = { "": 1, "旁白": 1, narr: 1, narration: 1 };
  var dom = { dialogBox: document.querySelector(".vn-dialog") };
  [
    "title-screen", "title-cover", "title-heading", "title-subtitle", "title-meta",
    "btn-start", "btn-continue", "stage", "bg-layer", "ambient-back", "sprite-layer",
    "ambient-front", "cg-layer", "cg-toggle", "stats-layer", "progress-pill",
    "player-portrait", "nameplate", "speaker-name", "dialog-text",
    "ctc", "tb-voice", "tb-auto", "tb-skip", "tb-backlog", "tb-save", "tb-load",
    "tb-hide", "tb-settings", "tb-title", "restore-hint", "end-overlay", "end-title",
    "end-restart", "end-title-btn", "modal-backdrop", "modal-title", "modal-close", "modal-body",
  ].forEach(function (slug) {
    var camel = slug.replace(/-([a-z])/g, function (_m, ch) { return ch.toUpperCase(); });
    dom[camel] = document.getElementById("vn-" + slug);
  });

  function mk(tag, cls, text, attrs) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (attrs) Object.keys(attrs).forEach(function (k) { node[k] = attrs[k]; });
    return node;
  }

  var label = function (k, fb) { return typeof L[k] === "string" && L[k] ? L[k] : fb; };
  function formatLabel(k, fb, vars) {
    var text = label(k, fb);
    if (vars) Object.keys(vars).forEach(function (v) { text = text.replace("{" + v + "}", String(vars[v])); });
    return text;
  }

  function readStorage(key, fallback) {
    try { var p = JSON.parse(window.localStorage.getItem(key) || "null"); return p && typeof p === "object" ? p : fallback; }
    catch (_e) { return fallback; }
  }
  function writeStorage(key, val) { try { window.localStorage.setItem(key, JSON.stringify(val)); } catch (_e) {} }

  var settings = Object.assign(
    { typeSpeed: 34, autoDelay: 1.6, bgmVolume: 0.45, ambientVolume: 0.5, voiceVolume: 1.0, autoVoice: true },
    readStorage(SETTINGS_KEY, {}),
  );
  var state = {
    started: false, index: 0, maxVisited: 0, typing: false, typedChars: 0, typeTimer: 0,
    autoMode: false, skipMode: false, autoTimer: 0, skipTimer: 0, uiHidden: false, cgDismissed: false,
    voicePlaying: false, activeBgUrl: "", activeCgUrl: "", activeBgmUrl: "",
    ambientAudio: new Map(), voiceToken: 0, modalKind: "",
  };
  var bgmAudio = Object.assign(new Audio(), { loop: true, preload: "auto" });
  var voiceAudio = Object.assign(new Audio(), { preload: "auto" });
  var spriteNodes = new Map();
  var stageCfg = data.stage || {};
  dom.stage.style.setProperty("--vn-sprite-runtime-offset-x", (Number(stageCfg.spriteOffsetX) || 0) + "px");
  dom.stage.style.setProperty("--vn-sprite-runtime-offset-y", (Number(stageCfg.spriteOffsetY) || 0) + "px");

  function createMediaElement(url) {
    if (VIDEO_RE.test(url)) {
      var video = mk("video", "", undefined, { src: url, autoplay: true, loop: true, muted: true, playsInline: true });
      video.play().catch(function () {});
      return video;
    }
    return mk("img", "", undefined, { src: url, alt: "" });
  }

  var fx = window.__SHINSEKAI_VN_EFFECTS__({
    dom: dom,
    state: state,
    settings: settings,
    mk: mk,
    createMediaElement: createMediaElement,
    isVideoUrl: function (url) { return VIDEO_RE.test(url); },
  });

  function applyBackground(url) {
    if (state.activeBgUrl === url) return;
    state.activeBgUrl = url; dom.bgLayer.innerHTML = "";
    if (url) dom.bgLayer.appendChild(createMediaElement(url));
  }

  function applyCg(url) {
    var effective = state.cgDismissed ? "" : url;
    dom.cgToggle.hidden = !url;
    if (url) dom.cgToggle.textContent = label(state.cgDismissed ? "cgView" : "cgExit", state.cgDismissed ? "View CG" : "Hide CG");
    if (state.activeCgUrl === effective) return;
    state.activeCgUrl = effective; dom.cgLayer.innerHTML = ""; dom.cgLayer.hidden = !effective;
    if (effective) dom.cgLayer.appendChild(createMediaElement(effective));
  }

  function resolvedSpriteSlot(sp, fallbackIndex) {
    var slot = sp && sp.slot;
    if (typeof slot === "number" && Math.floor(slot) === slot && slot >= 0 && slot < 3) return slot;
    return Math.min(Math.max(0, fallbackIndex), 2);
  }

  function spriteAxisCenter(sprites, sp, fallbackIndex) {
    if (!sprites.length) return 50;
    var slots = sprites.map(function (item, idx) { return resolvedSpriteSlot(item.sp || item, idx); });
    var minSlot = Math.min.apply(null, slots);
    var maxSlot = Math.max.apply(null, slots);
    var slot = resolvedSpriteSlot(sp, fallbackIndex);
    var compensation = 0.5 - (minSlot + maxSlot + 2) / 6;
    return ((slot + 1) / 3 + compensation) * 100;
  }

  function spriteIdentityKey(sp, rank) {
    return String(sp.characterName || sp.label || sp.id || ("slot-" + rank)).trim();
  }

  function clearSprites() {
    spriteNodes.forEach(function (rec) { window.clearTimeout(rec.motionTimer); });
    spriteNodes.clear();
    dom.spriteLayer.innerHTML = "";
  }

  function applySprites(sprites, activeSpeaker, motions) {
    var valid = (Array.isArray(sprites) ? sprites : [])
      .map(function (sp, idx) { return { sp: sp, idx: idx }; })
      .filter(function (item) { return item.sp && item.sp.url; });
    if (!valid.length) return clearSprites();
    valid.sort(function (a, b) {
      var sa = typeof a.sp.slot === "number" ? a.sp.slot : a.idx;
      var sb = typeof b.sp.slot === "number" ? b.sp.slot : b.idx;
      return sa !== sb ? sa - sb : a.idx - b.idx;
    });
    var speaker = String(activeSpeaker || "").trim();
    var hasSpeaker = speaker.length > 0 && valid.some(function (item) {
      return String(item.sp.characterName || item.sp.label || "").trim() === speaker;
    });
    var nextKeys = {};
    valid.forEach(function (item, rank) {
      var sp = item.sp;
      var key = spriteIdentityKey(sp, rank);
      nextKeys[key] = true;
      var speaking = hasSpeaker && String(sp.characterName || sp.label || "").trim() === speaker;
      var framing = fx.normalizedFraming(sp.framing);
      var fSig = fx.framingSignature(framing);
      var scaleVal = typeof sp.scale === "number" ? sp.scale : (sp.scale != null ? Number(sp.scale) : 1);
      var rec = spriteNodes.get(key);
      if (!rec) {
        var fig = mk("figure", "vn-sprite");
        var motionBox = mk("div", "vn-sprite-motion");
        var built = fx.buildSpriteContent(sp, framing, true);
        motionBox.appendChild(built.contentEl);
        motionBox.addEventListener("animationend", function (ev) {
          if (ev.target === motionBox) motionBox.removeAttribute("data-motion");
        });
        fig.appendChild(motionBox);
        dom.spriteLayer.appendChild(fig);
        rec = {
          fig: fig, motionBox: motionBox, contentEl: built.contentEl, mediaEl: built.mediaEl,
          url: sp.url, isVideo: built.isVideo, framed: built.framed, framingSig: fSig, motionTimer: 0,
        };
        spriteNodes.set(key, rec);
      } else {
        var nextIsVideo = VIDEO_RE.test(sp.url);
        if (rec.framingSig !== fSig || rec.isVideo !== nextIsVideo || rec.framed !== Boolean(framing)) {
          var rebuilt = fx.buildSpriteContent(sp, framing, false);
          rec.motionBox.replaceChild(rebuilt.contentEl, rec.contentEl);
          rec.contentEl = rebuilt.contentEl;
          rec.mediaEl = rebuilt.mediaEl;
          rec.isVideo = rebuilt.isVideo;
          rec.framingSig = fSig;
          rec.framed = rebuilt.framed;
          rec.url = sp.url;
        } else if (rec.url !== sp.url) {
          rec.mediaEl.src = sp.url;
          if (rec.isVideo) rec.mediaEl.play().catch(function () {});
          rec.url = sp.url;
        }
      }
      rec.fig.setAttribute("data-speaking", speaking ? "true" : "false");
      rec.fig.setAttribute("data-dim", hasSpeaker && !speaking ? "true" : "false");
      rec.fig.style.setProperty("--sprite-axis-center", spriteAxisCenter(valid, sp, rank) + "%");
      rec.fig.style.setProperty("--sprite-layer-order", String(rank + 1));
      rec.fig.style.setProperty("--sprite-offset-x", (sp.x || 0) + "px");
      rec.fig.style.setProperty("--sprite-offset-y", (sp.y || 0) + "px");
      rec.fig.style.setProperty("--sprite-scale", String(isFinite(scaleVal) ? scaleVal : 1));
      fx.triggerSpriteMotion(rec, fx.findSpriteMotion(motions, sp));
    });
    spriteNodes.forEach(function (rec, key) {
      if (!nextKeys[key]) {
        window.clearTimeout(rec.motionTimer);
        rec.fig.remove();
        spriteNodes.delete(key);
      }
    });
  }

  function syncBgm(url) {
    bgmAudio.volume = settings.bgmVolume;
    if (state.activeBgmUrl === url) return;
    state.activeBgmUrl = url;
    if (!url) { bgmAudio.pause(); bgmAudio.removeAttribute("src"); return; }
    bgmAudio.src = url;
    bgmAudio.play().catch(function () {});
  }

  function stopVoice() {
    state.voiceToken += 1;
    state.voicePlaying = false;
    voiceAudio.pause();
    voiceAudio.onended = voiceAudio.onerror = null;
  }

  function playVoiceList(urls, volume) {
    stopVoice();
    if (!Array.isArray(urls) || !urls.length) return;
    var token = state.voiceToken, segIdx = 0;
    state.voicePlaying = true;
    var playNext = function () {
      if (token !== state.voiceToken) return;
      if (segIdx >= urls.length) { state.voicePlaying = false; scheduleAutoIfReady(); return; }
      voiceAudio.src = urls[segIdx++];
      voiceAudio.volume = Math.max(0, Math.min(1, (typeof volume === "number" ? volume : 1) * settings.voiceVolume));
      voiceAudio.onended = voiceAudio.onerror = playNext;
      voiceAudio.play().catch(function () { state.voicePlaying = false; scheduleAutoIfReady(); });
    };
    playNext();
  }

  function finishTyping() {
    window.clearInterval(state.typeTimer);
    state.typeTimer = 0;
    state.typing = false;
    var entry = data.entries[state.index];
    dom.dialogText.textContent = entry ? entry.text || "" : "";
    dom.ctc.hidden = false;
    scheduleAutoIfReady();
  }

  function startTyping(text) {
    window.clearInterval(state.typeTimer);
    var chars = Array.from(text || "");
    if (state.skipMode || settings.typeSpeed >= 95 || !chars.length) return finishTyping();
    state.typing = true;
    state.typedChars = 0;
    dom.dialogText.textContent = "";
    dom.ctc.hidden = true;
    var intervalMs = Math.max(12, Math.round(1000 / Math.max(8, settings.typeSpeed)));
    state.typeTimer = window.setInterval(function () {
      state.typedChars += 1;
      dom.dialogText.textContent = chars.slice(0, state.typedChars).join("");
      if (state.typedChars >= chars.length) finishTyping();
    }, intervalMs);
  }

  function scheduleAutoIfReady() {
    window.clearTimeout(state.autoTimer);
    window.clearTimeout(state.skipTimer);
    if (!state.started || state.modalKind || !dom.endOverlay.hidden) return;
    if (state.skipMode) state.skipTimer = window.setTimeout(advance, 120);
    else if (state.autoMode && !state.typing && !state.voicePlaying) {
      state.autoTimer = window.setTimeout(advance, Math.round(settings.autoDelay * 1000));
    }
  }

  function saveSlot(slotId) {
    var entry = data.entries[state.index];
    if (!entry) return;
    var saves = readStorage(SAVES_KEY, {});
    saves[slotId] = {
      index: state.index, maxVisited: state.maxVisited, speaker: entry.speaker || "",
      excerpt: String(entry.text || "").slice(0, 64), savedAt: Date.now(),
    };
    writeStorage(SAVES_KEY, saves);
  }

  function renderEntry(index) {
    if (index < 0) index = 0;
    if (index >= data.entries.length) {
      setAuto(false); setSkip(false);
      dom.endOverlay.hidden = false;
      return;
    }
    dom.endOverlay.hidden = true;
    state.index = index;
    state.maxVisited = Math.max(state.maxVisited, index);
    state.cgDismissed = false;
    var entry = data.entries[index];
    applyBackground(entry.background || "");
    applyCg(entry.cg || "");
    fx.syncAmbientEffects(entry.ambientEffects);
    applySprites(entry.sprites, entry.speaker, entry.motions);
    fx.applyStats(entry.stats);
    fx.applyPortrait(entry.playerPortrait);
    syncBgm(entry.bgm || "");
    var rawSpeaker = String(entry.speaker || "").trim();
    var isNarration = entry.role !== "user" && Boolean(NARR_SPEAKERS[rawSpeaker.toLowerCase()]);
    var dialogRole = entry.role === "user" ? "user" : (isNarration ? "narration" : "assistant");
    var speakerText = isNarration ? "" : (rawSpeaker || (entry.role === "system" ? label("system", "System") : ""));
    dom.dialogBox.setAttribute("data-role", dialogRole);
    dom.nameplate.hidden = !speakerText;
    dom.speakerName.textContent = speakerText;
    dom.progressPill.textContent = index + 1 + " / " + data.entries.length;
    dom.tbVoice.disabled = !(Array.isArray(entry.voices) && entry.voices.length > 0);
    startTyping(entry.text || "");
    if (settings.autoVoice && !state.skipMode && Array.isArray(entry.voices) && entry.voices.length) {
      playVoiceList(entry.voices, entry.voiceVolume);
    } else {
      stopVoice();
    }
    saveSlot("auto");
  }

  function advance() {
    window.clearTimeout(state.autoTimer);
    window.clearTimeout(state.skipTimer);
    if (!state.started || state.modalKind) return;
    if (state.uiHidden) return toggleUiHidden(false);
    if (state.typing) return finishTyping();
    renderEntry(state.index + 1);
  }

  function setAuto(on) {
    state.autoMode = Boolean(on);
    if (state.autoMode) setSkip(false);
    dom.tbAuto.setAttribute("data-active", state.autoMode ? "true" : "false");
    if (state.autoMode) scheduleAutoIfReady();
    else window.clearTimeout(state.autoTimer);
  }

  function setSkip(on) {
    state.skipMode = Boolean(on);
    if (state.skipMode) setAuto(false);
    dom.tbSkip.setAttribute("data-active", state.skipMode ? "true" : "false");
    if (state.skipMode) { stopVoice(); if (state.typing) finishTyping(); else scheduleAutoIfReady(); }
    else window.clearTimeout(state.skipTimer);
  }

  function toggleUiHidden(next) {
    state.uiHidden = typeof next === "boolean" ? next : !state.uiHidden;
    dom.stage.setAttribute("data-ui-hidden", state.uiHidden ? "true" : "false");
    dom.restoreHint.hidden = !state.uiHidden;
  }

  function startPlayback(startIndex) {
    clearSprites();
    state.started = true; dom.titleScreen.hidden = true; dom.stage.hidden = false; renderEntry(startIndex || 0);
  }

  function returnToTitle() {
    setAuto(false); setSkip(false); stopVoice(); syncBgm(""); fx.syncAmbientEffects([]); clearSprites();
    state.started = false; dom.stage.hidden = dom.endOverlay.hidden = true;
    refreshTitleScreen(); dom.titleScreen.hidden = false;
  }

  var modals = window.__SHINSEKAI_VN_MODALS__({
    data: data,
    dom: dom,
    state: state,
    settings: settings,
    mk: mk,
    label: label,
    formatLabel: formatLabel,
    readStorage: readStorage,
    writeStorage: writeStorage,
    SAVES_KEY: SAVES_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    SLOT_IDS: SLOT_IDS,
    NARR_SPEAKERS: NARR_SPEAKERS,
    setAuto: setAuto,
    setSkip: setSkip,
    scheduleAutoIfReady: scheduleAutoIfReady,
    playVoiceList: playVoiceList,
    renderEntry: renderEntry,
    saveSlot: saveSlot,
    startPlayback: startPlayback,
    applyAudioVolumes: function () {
      bgmAudio.volume = settings.bgmVolume;
      state.ambientAudio.forEach(function (a) { a.audio.volume = settings.ambientVolume; });
    },
  });
  var closeModal = modals.closeModal;
  var openBacklog = modals.openBacklog;
  var openSaveLoad = modals.openSaveLoad;
  var openSettings = modals.openSettings;

  function refreshTitleScreen() {
    var meta = data.meta || {};
    dom.titleHeading.textContent = meta.title || document.title;
    dom.titleSubtitle.textContent = meta.subtitle || "";
    dom.titleSubtitle.hidden = !meta.subtitle;
    dom.titleCover.innerHTML = "";
    if (meta.coverUrl) dom.titleCover.appendChild(createMediaElement(meta.coverUrl));
    dom.titleMeta.innerHTML = "";
    [formatLabel("linesCount", "{count} lines", { count: data.entries.length }),
      meta.voiceCount ? formatLabel("voicesCount", "{count} voices", { count: meta.voiceCount }) : ""].forEach(function (txt) {
      if (txt) dom.titleMeta.appendChild(mk("span", "vn-meta-chip", txt));
    });
    var saves = readStorage(SAVES_KEY, {});
    dom.btnContinue.hidden = !["auto"].concat(SLOT_IDS).some(function (k) { return Boolean(saves[k]); });
  }

  function wireEvents() {
    dom.restoreHint.textContent = label("restoreUiHint", "Click or press H / Esc to show UI");
    dom.endTitle.textContent = label("endTitle", "Fin");
    [
      [dom.btnStart, "start", "Start", function () { startPlayback(0); }],
      [dom.btnContinue, "continueGame", "Continue", function () {
        var saves = readStorage(SAVES_KEY, {}), latest = saves.auto;
        Object.keys(saves).forEach(function (k) { if (!latest || (saves[k] && saves[k].savedAt > latest.savedAt)) latest = saves[k]; });
        startPlayback(latest ? Number(latest.index) || 0 : 0);
      }],
      [dom.tbVoice, "replayVoice", "Voice", function () {
        var e = data.entries[state.index];
        if (e && Array.isArray(e.voices) && e.voices.length) playVoiceList(e.voices, e.voiceVolume);
      }],
      [dom.tbAuto, "autoPlay", "Auto", function () { setAuto(!state.autoMode); }],
      [dom.tbSkip, "skip", "Skip", function () { setSkip(!state.skipMode); }],
      [dom.tbBacklog, "backlog", "History", openBacklog],
      [dom.tbSave, "save", "Save", function () { openSaveLoad("save"); }],
      [dom.tbLoad, "load", "Load", function () { openSaveLoad("load"); }],
      [dom.tbHide, "hideUi", "Hide UI", function () { toggleUiHidden(true); }],
      [dom.tbSettings, "settings", "Settings", openSettings],
      [dom.tbTitle, "titleScreen", "Title", returnToTitle],
      [dom.endRestart, "endRestart", "Restart", function () { startPlayback(0); }],
      [dom.endTitleBtn, "endBackTitle", "Title", returnToTitle],
      [dom.modalClose, "modalClose", "Close", closeModal],
    ].forEach(function (item) {
      item[0].textContent = label(item[1], item[2]);
      item[0].addEventListener("click", function (ev) { ev.stopPropagation(); item[3](); });
    });

    dom.stage.addEventListener("click", function (ev) {
      if (!ev.target.closest("#vn-toolbar, #vn-cg-toggle, #vn-end-overlay")) advance();
    });
    dom.cgToggle.addEventListener("click", function (ev) {
      ev.stopPropagation(); state.cgDismissed = !state.cgDismissed;
      applyCg(data.entries[state.index] ? data.entries[state.index].cg || "" : "");
    });
    dom.modalBackdrop.addEventListener("click", function (ev) { if (ev.target === dom.modalBackdrop) closeModal(); });

    document.addEventListener("keydown", function (ev) {
      if (state.modalKind) { if (ev.key === "Escape") closeModal(); return; }
      if (!state.started) return;
      if (ev.key === " " || ev.key === "Enter" || ev.key === "ArrowRight") {
        if (document.activeElement && document.activeElement.tagName === "BUTTON") return;
        ev.preventDefault(); advance();
      } else if (ev.key === "ArrowLeft" && state.index > 0) {
        ev.preventDefault(); setAuto(false); setSkip(false); renderEntry(state.index - 1);
      } else if (ev.key === "a" || ev.key === "A") setAuto(!state.autoMode);
      else if (ev.key === "s" || ev.key === "S") setSkip(!state.skipMode);
      else if (ev.key === "l" || ev.key === "L") openBacklog();
      else if (ev.key === "h" || ev.key === "H" || ev.key === "Escape") toggleUiHidden();
    });
  }

  refreshTitleScreen();
  wireEvents();
})();
