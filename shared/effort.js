(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Effort: Fast / Balanced / Deep — only for models that support a real
  // thinking/reasoning control. Unsupported models never get these params.
  const EFFORT_LEVELS = ['fast', 'balanced', 'deep'];
  const EFFORT_LABELS = { fast: 'Fast', balanced: 'Balanced', deep: 'Deep' };
  function validEffort(v) { return EFFORT_LEVELS.includes(v) ? v : 'balanced'; }

  function effortSupport(caps, providerId, model, label) {
    const name = label || model || 'This model';
    if (caps && caps.thinking === true) return { enabled: true, kind: 'thinking', reason: '' };
    return {
      enabled: false, kind: '',
      reason: name + ' has no thinking/reasoning control, so Effort is off. Switch to a thinking model (e.g. Qwen3-VL) to use Fast / Balanced / Deep.'
    };
  }

  // Real params per provider. settings: {temperature, numCtx}
  function effortParams(level, providerId, settings) {
    const lvl = validEffort(level);
    const temp = settings && Number.isFinite(settings.temperature) ? settings.temperature : 0.7;
    const numCtx = settings && settings.numCtx ? settings.numCtx : 8192;
    if (providerId === 'ollama') {
      return {
        think: lvl !== 'fast',
        ollamaOptions: {
          temperature: lvl === 'deep' ? Math.min(temp, 0.6) : temp,
          num_ctx: lvl === 'fast' ? Math.min(numCtx, 4096) : lvl === 'deep' ? Math.max(numCtx, 16384) : numCtx,
          num_predict: lvl === 'fast' ? 512 : lvl === 'deep' ? 4096 : 2048
        },
        providerExtra: {}, builtin: null,
        historyLimit: lvl === 'fast' ? 12 : lvl === 'deep' ? 60 : 30
      };
    }
    if (providerId === 'builtin') {
      return {
        think: lvl !== 'fast', ollamaOptions: null, providerExtra: {},
        builtin: {
          maxTokens: lvl === 'fast' ? 512 : lvl === 'deep' ? 2048 : 1024,
          temperature: lvl === 'deep' ? Math.min(temp, 0.6) : temp
        },
        historyLimit: lvl === 'fast' ? 10 : lvl === 'deep' ? 40 : 24
      };
    }
    // OpenAI-compatible reasoning models (OpenAI o/gpt-5, Claude, Gemini,
    // DeepSeek reasoner, Grok reasoning via their compat endpoints).
    return {
      think: lvl !== 'fast', ollamaOptions: null,
      providerExtra: { reasoning_effort: lvl === 'fast' ? 'low' : lvl === 'deep' ? 'high' : 'medium' },
      builtin: null,
      historyLimit: lvl === 'fast' ? 16 : lvl === 'deep' ? 80 : 40
    };
  }

  // Trim old history for speed, keeping system + most recent turns.
  function trimHistory(messages, limit) {
    const msgs = Array.isArray(messages) ? messages : [];
    if (!limit || msgs.length <= limit) return msgs;
    const system = msgs.filter((m) => m.role === 'system');
    const rest = msgs.filter((m) => m.role !== 'system');
    return [...system, ...rest.slice(-Math.max(1, limit - system.length))];
  }

  return { EFFORT_LEVELS, EFFORT_LABELS, validEffort, effortSupport, effortParams, trimHistory };
});
