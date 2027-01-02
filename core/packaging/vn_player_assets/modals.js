(function () {
  "use strict";

  window.__SHINSEKAI_VN_MODALS__ = function (ctx) {
    var data = ctx.data;
    var dom = ctx.dom;
    var state = ctx.state;
    var settings = ctx.settings;
    var mk = ctx.mk;
    var label = ctx.label;
    var formatLabel = ctx.formatLabel;
    var readStorage = ctx.readStorage;
    var writeStorage = ctx.writeStorage;
    var SAVES_KEY = ctx.SAVES_KEY;
    var SETTINGS_KEY = ctx.SETTINGS_KEY;
    var SLOT_IDS = ctx.SLOT_IDS;
    var NARR_SPEAKERS = ctx.NARR_SPEAKERS;

    function openModal(kind, titleText) {
      ctx.setAuto(false);
      ctx.setSkip(false);
      state.modalKind = kind;
      dom.modalTitle.textContent = titleText;
      dom.modalBody.innerHTML = "";
      dom.modalBackdrop.hidden = false;
      dom.modalClose.focus();
    }

    function closeModal() {
      state.modalKind = "";
      dom.modalBackdrop.hidden = true;
      dom.modalBody.innerHTML = "";
      ctx.scheduleAutoIfReady();
    }

    function openBacklog() {
      openModal("backlog", label("backlogTitle", "History"));
      for (var i = 0; i <= state.maxVisited && i < data.entries.length; i++) {
        (function (idx) {
          var entry = data.entries[idx];
          var card = mk("article", "vn-backlog-item");
          var head = mk("div", "vn-backlog-item__head");
          var actions = mk("div");
          if (Array.isArray(entry.voices) && entry.voices.length) {
            var vBtn = mk("button", "vn-tb-btn", label("replayVoice", "Voice"), { type: "button" });
            vBtn.addEventListener("click", function () { ctx.playVoiceList(entry.voices, entry.voiceVolume); });
            actions.appendChild(vBtn);
          }
          var jBtn = mk("button", "vn-tb-btn", label("jumpHere", "Jump"), { type: "button" });
          jBtn.addEventListener("click", function () { closeModal(); ctx.renderEntry(idx); });
          actions.appendChild(jBtn);
          var backlogSpeaker = NARR_SPEAKERS[String(entry.speaker || "").trim().toLowerCase()]
            ? label("narration", "Narration")
            : entry.speaker;
          head.append(mk("strong", "", backlogSpeaker), actions);
          card.append(head, mk("p", "vn-backlog-item__text", entry.text || ""));
          dom.modalBody.appendChild(card);
        })(i);
      }
      dom.modalBody.scrollTop = dom.modalBody.scrollHeight;
    }

    function openSaveLoad(mode) {
      openModal(mode, label(mode === "save" ? "saveTitle" : "loadTitle", mode));
      var saves = readStorage(SAVES_KEY, {});
      (mode === "load" ? ["auto"].concat(SLOT_IDS) : SLOT_IDS).forEach(function (k) {
        var rec = saves[k];
        var row = mk("article", "vn-slot-item");
        var head = mk("div", "vn-slot-item__head");
        var slotTitle = k === "auto"
          ? label("autosaveSlot", "Autosave")
          : formatLabel("manualSlot", "Slot {slot}", { slot: k });
        var btn = mk("button", "vn-tb-btn", label(mode === "save" ? "save" : "load", mode), {
          type: "button",
          disabled: mode === "load" && !rec,
        });
        btn.addEventListener("click", function () {
          if (mode === "save") { ctx.saveSlot(k); openSaveLoad("save"); }
          else if (rec) {
            closeModal();
            ctx.startPlayback(Math.min(data.entries.length - 1, Math.max(0, Number(rec.index) || 0)));
          }
        });
        head.append(mk("strong", "", slotTitle), btn);
        var summary = rec
          ? "#" + (Number(rec.index) + 1) + " · " + (rec.speaker ? rec.speaker + ": " : "") + rec.excerpt
          : label("emptySlot", "Empty");
        row.append(head, mk("p", "vn-backlog-item__text", summary));
        dom.modalBody.appendChild(row);
      });
    }

    function openSettings() {
      openModal("settings", label("settingsTitle", "Settings"));
      [
        ["typeSpeed", "Text speed", 10, 100, 2],
        ["autoDelay", "Auto delay (s)", 0.4, 5, 0.2],
        ["bgmVolume", "BGM", 0, 1, 0.05],
        ["ambientVolume", "Ambient", 0, 1, 0.05],
        ["voiceVolume", "Voice", 0, 1, 0.05],
      ].forEach(function (item) {
        var key = item[0];
        var row = mk("label", "vn-setting-row");
        var input = mk("input", "", undefined, {
          type: "range",
          min: String(item[2]),
          max: String(item[3]),
          step: String(item[4]),
          value: String(settings[key]),
        });
        input.addEventListener("input", function () {
          settings[key] = Number(input.value);
          ctx.applyAudioVolumes();
          writeStorage(SETTINGS_KEY, settings);
        });
        row.append(mk("span", "", label(key, item[1])), input);
        dom.modalBody.appendChild(row);
      });
      var tRow = mk("label", "vn-setting-row");
      var check = mk("input", "", undefined, { type: "checkbox", checked: Boolean(settings.autoVoice) });
      check.addEventListener("change", function () {
        settings.autoVoice = check.checked;
        writeStorage(SETTINGS_KEY, settings);
      });
      tRow.append(mk("span", "", label("autoPlayVoice", "Auto-play voice")), check);
      dom.modalBody.appendChild(tRow);
    }

    return {
      closeModal: closeModal,
      openBacklog: openBacklog,
      openSaveLoad: openSaveLoad,
      openSettings: openSettings,
    };
  };
})();
