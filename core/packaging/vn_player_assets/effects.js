(function () {
  "use strict";

  var VIDEO_RE = /\.(mp4|webm)(\?.*)?$/i;

  window.__SHINSEKAI_VN_EFFECTS__ = function (ctx) {
    var dom = ctx.dom;
    var state = ctx.state;
    var settings = ctx.settings;
    var mk = ctx.mk;
    var createMediaElement = ctx.createMediaElement;

    function normalizedFraming(framing) {
      if (!framing || typeof framing !== "object") return null;
      var ratio = Number(framing.heightRatio);
      if (!isFinite(ratio) || ratio >= 1) return null;
      ratio = Math.min(1, Math.max(0.2, ratio));
      var pos = Number(framing.verticalPosition);
      pos = isFinite(pos) ? Math.min(1, Math.max(-1, pos)) : 0;
      return { heightRatio: ratio, verticalPosition: pos };
    }

    function framingSignature(framing) {
      return framing ? framing.heightRatio.toFixed(4) + ":" + framing.verticalPosition.toFixed(4) : "full";
    }

    function buildSpriteContent(sp, framing, isNew) {
      var enterCls = isNew ? " vn-sprite-content--enter" : "";
      var media = createMediaElement(sp.url);
      if (!framing) {
        media.className = "vn-sprite-content" + enterCls;
        return { contentEl: media, mediaEl: media, isVideo: VIDEO_RE.test(sp.url), framed: false };
      }
      var frameEl = mk("div", "vn-sprite-content vn-sprite-frame vn-sprite--framed" + enterCls);
      frameEl.style.aspectRatio = "1";
      var updateRatio = function (w, h) {
        if (w > 0 && h > 0) frameEl.style.aspectRatio = String(w / h);
      };
      if (media.tagName === "VIDEO") {
        media.addEventListener("loadedmetadata", function () { updateRatio(media.videoWidth, media.videoHeight); });
      } else {
        media.addEventListener("load", function () { updateRatio(media.naturalWidth, media.naturalHeight); });
      }
      media.className = "vn-sprite-static-image";
      var surface = mk("div", "vn-sprite-framing-surface");
      var offset = ((1 - framing.heightRatio) * framing.verticalPosition * -100) / framing.heightRatio;
      surface.style.transform = "translateY(" + (offset === 0 ? 0 : offset) + "%) scale(" + (1 / framing.heightRatio) + ")";
      surface.style.transformOrigin = "top center";
      surface.appendChild(media);
      frameEl.appendChild(surface);
      return { contentEl: frameEl, mediaEl: media, isVideo: VIDEO_RE.test(sp.url), framed: true };
    }

    function triggerSpriteMotion(rec, motionItem) {
      window.clearTimeout(rec.motionTimer);
      rec.motionBox.removeAttribute("data-motion");
      if (!motionItem || !motionItem.motion) return;
      var durationMs = Math.max(200, Number(motionItem.durationMs) || 600);
      rec.motionBox.style.setProperty("--sprite-motion-duration", durationMs + "ms");
      void rec.motionBox.offsetWidth;
      rec.motionBox.setAttribute("data-motion", String(motionItem.motion));
      rec.motionTimer = window.setTimeout(function () { rec.motionBox.removeAttribute("data-motion"); }, durationMs + 120);
    }

    function findSpriteMotion(motions, sp) {
      if (!Array.isArray(motions) || !motions.length) return null;
      var names = [sp.characterName, sp.label, sp.id]
        .map(function (v) { return String(v || "").trim().toLowerCase(); })
        .filter(Boolean);
      for (var i = 0; i < motions.length; i++) {
        var m = motions[i];
        if (!m || !m.motion) continue;
        var target = String(m.characterName || "").trim().toLowerCase();
        if (target && names.indexOf(target) >= 0) return m;
      }
      return null;
    }

    function syncAmbientEffects(effects) {
      var list = Array.isArray(effects) ? effects : [];
      dom.ambientBack.innerHTML = "";
      dom.ambientFront.innerHTML = "";
      var activeKeys = {};
      list.forEach(function (item) {
        if (!item || !item.url) return;
        (item.layer === "front" ? dom.ambientFront : dom.ambientBack).appendChild(createMediaElement(item.url));
        if (!item.audioUrl) return;
        var key = String(item.key || item.audioUrl);
        activeKeys[key] = item.audioUrl;
        var existing = state.ambientAudio.get(key);
        if (!existing || existing.url !== item.audioUrl) {
          if (existing) existing.audio.pause();
          var aud = new Audio(item.audioUrl);
          aud.loop = true;
          aud.volume = settings.ambientVolume;
          aud.play().catch(function () {});
          state.ambientAudio.set(key, { url: item.audioUrl, audio: aud });
        } else {
          existing.audio.volume = settings.ambientVolume;
        }
      });
      state.ambientAudio.forEach(function (entry, key) {
        if (!activeKeys[key]) { entry.audio.pause(); state.ambientAudio.delete(key); }
      });
    }

    function applyStats(stats) {
      dom.statsLayer.innerHTML = "";
      var list = Array.isArray(stats) ? stats : [];
      dom.statsLayer.hidden = !list.length;
      list.forEach(function (st) {
        var card = mk("div", "vn-stat-item"), row = mk("div", "vn-stat-item__row");
        var hasMax = typeof st.max === "number" && st.max > 0;
        row.append(mk("span", "", String(st.label || "")), mk("strong", "", hasMax ? st.value + " / " + st.max : String(st.value)));
        card.appendChild(row);
        if (hasMax) {
          var bar = mk("div", "vn-stat-item__bar"), fill = mk("div", "vn-stat-item__fill");
          fill.style.width = Math.max(0, Math.min(100, (Number(st.value) / st.max) * 100)) + "%";
          bar.appendChild(fill); card.appendChild(bar);
        }
        dom.statsLayer.appendChild(card);
      });
    }

    function applyPortrait(portrait) {
      dom.playerPortrait.innerHTML = "";
      if (!portrait || !portrait.url) {
        dom.playerPortrait.hidden = true;
        dom.dialogBox.removeAttribute("data-has-portrait");
        return;
      }
      var img = mk("img", "", undefined, { src: portrait.url, alt: portrait.characterName || "" });
      if (portrait.crop && typeof portrait.crop.x === "number" && typeof portrait.crop.y === "number") {
        img.style.objectPosition = Math.round(portrait.crop.x * 100) + "% " + Math.round(portrait.crop.y * 100) + "%";
      }
      dom.playerPortrait.appendChild(img);
      dom.playerPortrait.hidden = false;
      dom.dialogBox.setAttribute("data-has-portrait", "true");
    }

    return {
      normalizedFraming: normalizedFraming,
      framingSignature: framingSignature,
      buildSpriteContent: buildSpriteContent,
      triggerSpriteMotion: triggerSpriteMotion,
      findSpriteMotion: findSpriteMotion,
      syncAmbientEffects: syncAmbientEffects,
      applyStats: applyStats,
      applyPortrait: applyPortrait,
    };
  };
})();
