(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Model deletion planning: after deleting a downloaded model, the default
  // and the in-use selection must always point at a model that still exists
  // (or at the not-yet-downloaded default AI, with an honest prompt).

  // Ollama treats "name" and "name:latest" as the same model.
  function sameModelName(a, b) {
    if (!a || !b) return false;
    return a === b || a === b + ':latest' || b === a + ':latest';
  }

  // models: [{name, size}] from /api/tags (ALL local models, catalog or not).
  // Returns the selection/default to use after `deleted` is removed.
  function planOllamaDelete({ models, deleted, currentModel, defaultModel, fallbackDefault }) {
    const remaining = (models || []).filter((m) => m && m.name && !sameModelName(m.name, deleted));
    const names = remaining.map((m) => m.name);
    const pick = () => {
      if (defaultModel && names.some((n) => sameModelName(n, defaultModel))) {
        return names.find((n) => sameModelName(n, defaultModel));
      }
      if (fallbackDefault && names.some((n) => sameModelName(n, fallbackDefault))) {
        return names.find((n) => sameModelName(n, fallbackDefault));
      }
      return names[0] || '';
    };
    const replacement = pick();
    const wasCurrent = sameModelName(currentModel, deleted);
    const wasDefault = sameModelName(defaultModel, deleted);
    return {
      remaining: names,
      wasCurrent,
      wasDefault,
      replacement,
      // No local model left: fall back to the default AI name (not
      // downloaded) so onboarding offers the one-click download again.
      currentModel: wasCurrent ? (replacement || fallbackDefault || '') : currentModel,
      defaultModel: wasDefault ? (replacement || fallbackDefault || '') : defaultModel,
      noneLeft: names.length === 0
    };
  }

  // downloaded: [builtin model ids]; currentModel/isDefault from builtin store.
  function planBuiltinDelete({ downloaded, deleted, currentModel, isDefault }) {
    const remaining = (downloaded || []).filter((id) => id !== deleted);
    const wasCurrent = currentModel === deleted;
    const replacement = remaining[0] || '';
    return {
      remaining,
      wasCurrent,
      replacement,
      currentModel: wasCurrent ? replacement : currentModel,
      // Default transfers to the replacement; with none left there is no
      // built-in default any more.
      isDefault: remaining.length ? !!isDefault : false,
      noneLeft: remaining.length === 0
    };
  }

  // Rough total space used by downloaded models (bytes). Built-in sizes are
  // catalog approximations (sizeGB), Ollama sizes are exact from /api/tags.
  function totalDownloadedBytes(ollamaModels, builtinModels) {
    let total = 0;
    for (const m of ollamaModels || []) total += Number(m && m.size) || 0;
    for (const m of builtinModels || []) total += Math.round((Number(m && m.sizeGB) || 0) * 1e9);
    return total;
  }

  function friendlyDeleteError(err, label) {
    const msg = String((err && err.message) || err || '');
    if (/ECONNREFUSED|fetch failed|network|not running|timed? ?out/i.test(msg)) {
      return 'Could not delete ' + label + ': Ollama is not answering. Start Ollama, then press Delete again — the model is still on your computer.';
    }
    if (/404|not found|no such/i.test(msg)) {
      return label + ' was not found — it may already be deleted. The list has been refreshed.';
    }
    if (/in use|busy|loaded|running/i.test(msg)) {
      return 'Could not delete ' + label + ' while it is in use. Stop the current reply or switch model, then press Delete again.';
    }
    return 'Could not delete ' + label + ': ' + msg.slice(0, 200) + ' Press Delete to try again.';
  }

  return { sameModelName, planOllamaDelete, planBuiltinDelete, totalDownloadedBytes, friendlyDeleteError };
});
