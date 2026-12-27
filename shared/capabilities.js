(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Capability engine: what the SELECTED model can actually do, for every
  // provider (Ollama, built-in WebLLM, local servers, cloud APIs).
  // A cap is true (supported), false (known unsupported -> UI disabled with a
  // reason, params never sent), or null (unknown -> UI stays usable, request
  // is sent without optional params and errors are handled gracefully).
  const CAPS = ['vision', 'thinking', 'tools'];

  function capsFromList(list, known) {
    const set = new Set(Array.isArray(list) ? list : []);
    return {
      vision: set.has('vision'),
      thinking: set.has('thinking'),
      tools: set.has('tools'),
      code: set.has('code'),
      known: known !== false,
      source: ''
    };
  }
  // Ollama /api/show capabilities: ['completion','vision','thinking','tools',...]
  function normalizeOllamaCaps(list) {
    if (!Array.isArray(list)) return null;
    const map = { vision: 'vision', thinking: 'thinking', tools: 'tools' };
    const caps = capsFromList(list.map((c) => map[c]).filter(Boolean), true);
    caps.source = 'ollama-show';
    return caps;
  }

  // Name heuristics for OpenAI-compatible providers (LM Studio, Jan, cloud…).
  // Only well-known model families are claimed; anything else is "unknown".
  function providerModelCaps(providerId, model) {
    const m = String(model || '').toLowerCase();
    const done = (vision, thinking, tools) => ({ vision, thinking, tools, code: false, known: true, source: 'provider-metadata' });
    const unknown = () => ({ vision: null, thinking: null, tools: null, code: false, known: false, source: 'unknown' });
    if (!m) return unknown();
    // Reasoning-first families (thinking is inherent).
    if (/deepseek-r1|deepseek-reasoner|qwq|gpt-oss/.test(m)) return done(false, true, /gpt-oss/.test(m));
    if (/(^|\/)(o1|o3|o4)(-|$)/.test(m)) return done(true, true, true);
    if (/claude/.test(m)) return done(true, true, true);
    if (/gemini/.test(m)) return done(true, true, true);
    if (/gpt-4o|gpt-4\.1|gpt-5|chatgpt-4o/.test(m)) return done(true, /gpt-5/.test(m), true);
    if (/gpt-4-turbo|gpt-4-vision/.test(m)) return done(true, false, true);
    if (/gpt-3\.5|gpt-4(-|$)/.test(m)) return done(false, false, true);
    if (/grok/.test(m)) return done(/vision|grok-[34]|grok-4/.test(m) ? true : null, /grok-[34]|grok-4|mini.*reason|reason/.test(m), true);
    if (/pixtral|mistral.*vision|ministral/.test(m)) return done(true, false, true);
    if (/mistral|mixtral|codestral|devstral/.test(m)) return done(false, false, true);
    if (/deepseek/.test(m)) return done(false, false, true);
    if (/qwen.*vl|qwen.*vision|llava|moondream|minicpm-v|bakllava|gemma3|llama-?3\.2.*vision|llama-?4|phi-3\.5-vision|phi-4-multimodal/.test(m)) {
      return done(true, /qwen3/.test(m), /qwen|llama-?4/.test(m));
    }
    if (/qwen3/.test(m)) return done(false, true, true);
    if (/qwen2\.5|qwen2|llama-?3|llama3|hermes|command-r|firefunction|granite.*tool|smollm.*tool/.test(m)) {
      return done(false, false, true);
    }
    if (/phi-?4|phi-?3|gemma2|gemma-?2|tinyllama|smollm/.test(m)) return done(false, false, false);
    if (providerId === 'anthropic') return done(true, true, true);
    if (providerId === 'gemini') return done(true, true, true);
    return unknown();
  }

  // Feature gating for the composer/mode UI. Web search + Create image are
  // MindLoom app features (not model caps) and always stay available.
  function featureGates(caps, modelLabel) {
    const c = caps || { vision: null, thinking: null, tools: null, known: false };
    const name = modelLabel || 'This model';
    const gate = (cap, what) => {
      if (c[cap] === true) return { enabled: true, unknown: false, reason: '' };
      if (c[cap] === false) {
        return { enabled: false, unknown: false, reason: name + ' does not support ' + what + '. Switch model to use it.' };
      }
      return { enabled: true, unknown: true, reason: name + ': ' + what + ' support is unknown — MindLoom will try, and stop cleanly if the model refuses.' };
    };
    return {
      thinking: gate('thinking', 'deep thinking'),
      vision: gate('vision', 'image understanding'),
      tools: gate('tools', 'Agent tools'),
      webSearch: { enabled: true, unknown: false, reason: 'Web search is a MindLoom feature — works with any model (internet needed).' },
      createImage: { enabled: true, unknown: false, reason: 'Create image is a MindLoom feature — works with any model (free online service, internet needed).' }
    };
  }

  // Strip image payloads a model cannot see, so switching to a text-only
  // model mid-chat never sends broken image params with old history.
  function stripImagesIfNoVision(messages, caps) {
    if (!caps || caps.vision !== false) return messages;
    return (messages || []).map((m) => {
      if (!m || !m.images || !m.images.length) return m;
      const copy = { ...m };
      delete copy.images;
      if (!copy.content) copy.content = '(image attached earlier — this model cannot see images)';
      return copy;
    });
  }

  return { CAPS, capsFromList, normalizeOllamaCaps, providerModelCaps, featureGates, stripImagesIfNoVision };
});
