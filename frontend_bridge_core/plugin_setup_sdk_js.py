"""Browser bridge extension providing window.ShinsekaiHost.setup for custom setup pages."""

from __future__ import annotations

SETUP_BRIDGE_JS = r"""
  var setupState = { catalog: null, draft: null };
  var setupListeners = { catalog: new Set(), draft: new Set() };
  var pendingSetupRequests = new Map();
  var setupSeq = 0;

  function subscribeSetup(set, fn, opts) {
    if (typeof fn !== "function") return function () {};
    set.add(fn);
    if (opts && opts.immediate) {
      if (set === setupListeners.catalog && setupState.catalog !== null) fn(setupState.catalog);
      if (set === setupListeners.draft && setupState.draft !== null) fn(setupState.draft);
    }
    return function () { set.delete(fn); };
  }

  function requestSetupHost(type, extra) {
    return new Promise(function (resolve, reject) {
      if (!window.parent || window.parent === window) {
        reject(new Error("Shinsekai setup host is unavailable"));
        return;
      }
      setupSeq += 1;
      var requestId = "setup-" + String(Date.now()) + "-" + String(setupSeq);
      pendingSetupRequests.set(requestId, { resolve: resolve, reject: reject });
      postToParent({
        __shinsekai: "plugin-setup",
        type: type,
        requestId: requestId,
        ...(extra && typeof extra === "object" ? extra : {}),
      });
    });
  }

  window.addEventListener("message", function (event) {
    if (window.parent && event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.__shinsekai !== "plugin-setup") return;
    if (data.type === "setup.catalog") {
      setupState.catalog = data.catalog ?? null;
      setupListeners.catalog.forEach(function (fn) { fn(setupState.catalog); });
    } else if (data.type === "setup.draft") {
      setupState.draft = data.draft ?? null;
      setupListeners.draft.forEach(function (fn) { fn(setupState.draft); });
    } else if (data.type === "setup.response" && data.requestId) {
      var pending = pendingSetupRequests.get(data.requestId);
      if (!pending) return;
      pendingSetupRequests.delete(data.requestId);
      if (data.error) pending.reject(new Error(String(data.error)));
      else pending.resolve(data.result ?? null);
    }
  });

  if (window.ShinsekaiHost) {
    window.ShinsekaiHost.setup = {
      getCatalog: function () { return setupState.catalog; },
      onCatalogChange: function (fn, opts) { return subscribeSetup(setupListeners.catalog, fn, opts); },
      getDraft: function () { return setupState.draft; },
      onDraftChange: function (fn, opts) { return subscribeSetup(setupListeners.draft, fn, opts); },
      setDraft: function (patch) {
        if (!patch || typeof patch !== "object") return;
        postToParent({ __shinsekai: "plugin-setup", type: "setup.draft.patch", patch: patch });
      },
      openCharacterPicker: function (options) {
        return requestSetupHost("setup.picker.characters", { options: options || {} });
      },
      openPresetPicker: function (options) {
        return requestSetupHost("setup.picker.presets", { options: options || {} });
      },
      launch: function (overrides) {
        return requestSetupHost("setup.launch", { overrides: overrides || null });
      },
    };
  }
"""
