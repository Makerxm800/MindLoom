'use strict';
/* MindLoom Built-in engine: WebLLM (@mlc-ai/web-llm) running in the renderer
   on WebGPU. The library is loaded lazily (only when the user opens the
   built-in models or chats with one) so startup stays fast. Models download
   from Hugging Face once and are cached by the engine on this computer;
   after that they work offline. No Ollama, no key, no account. */
window.BuiltinEngine = (function () {
  let libPromise = null;
  let engine = null;
  let loadedModelId = '';
  let probeCache = null;

  function mock() { return window.__MINDLOOM_BUILTIN_MOCK__ || null; }

  function loadLib() {
    const m = mock();
    if (m) return Promise.resolve(m.lib);
    if (!libPromise) {
      libPromise = import('../node_modules/@mlc-ai/web-llm/lib/index.js').catch((err) => {
        libPromise = null;
        throw new Error('Could not load the built-in engine library: ' + (err && err.message || err));
      });
    }
    return libPromise;
  }

  async function probe() {
    const m = mock();
    if (m) return { ok: true, mock: true };
    if (probeCache) return probeCache;
    let result;
    if (!navigator.gpu) {
      result = { ok: false, reason: 'no-webgpu' };
    } else {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) result = { ok: false, reason: 'no-adapter' };
        else if (adapter.features && !adapter.features.has('shader-f16')) result = { ok: false, reason: 'no-f16' };
        else result = { ok: true };
      } catch {
        result = { ok: false, reason: 'no-adapter' };
      }
    }
    probeCache = result;
    return result;
  }

  async function hasModel(modelId) {
    const lib = await loadLib();
    try { return !!(await lib.hasModelInCache(modelId)); } catch { return false; }
  }
  async function deleteModel(modelId) {
    const lib = await loadLib();
    if (engine && loadedModelId === modelId) {
      try { await engine.unload(); } catch { /* already gone */ }
      engine = null;
      loadedModelId = '';
    }
    await lib.deleteModelAllInfoInCache(modelId);
  }
  function currentLoaded() { return loadedModelId; }

  // Download (if needed) + load a model. onProgress({progress 0..1, text}).
  // cancelFlag: {cancelled:boolean} — WebLLM has no download-abort API, so
  // cancelling stops waiting, unloads, and removes the partial cache once
  // the engine settles. The UI says so honestly.
  async function loadModel(modelId, onProgress, cancelFlag) {
    const lib = await loadLib();
    const report = (r) => {
      if (onProgress) onProgress({ progress: Number(r && r.progress) || 0, text: String((r && r.text) || '') });
    };
    if (engine && loadedModelId === modelId) { report({ progress: 1, text: 'Ready' }); return engine; }
    let promise;
    if (!engine) {
      promise = lib.CreateMLCEngine(modelId, { initProgressCallback: report });
    } else {
      if (engine.setInitProgressCallback) engine.setInitProgressCallback(report);
      promise = engine.reload(modelId).then(() => engine);
    }
    let created = null;
    try {
      created = await promise;
    } catch (err) {
      if (cancelFlag && cancelFlag.cancelled) {
        await deleteModel(modelId).catch(() => {});
        const e = new Error('cancelled'); e.cancelled = true; throw e;
      }
      throw err;
    }
    engine = created;
    loadedModelId = modelId;
    if (cancelFlag && cancelFlag.cancelled) {
      await deleteModel(modelId).catch(() => {});
      const e = new Error('cancelled'); e.cancelled = true; throw e;
    }
    return engine;
  }

  // Streaming chat. messages: OpenAI shape (content may be parts for vision).
  // onChunk({content, toolCalls}) per delta; resolves {toolCalls, usage}.
  async function chat({ modelId, messages, temperature, maxTokens, tools, onChunk, cancelFlag }) {
    const eng = await loadModel(modelId, null, null);
    const request = { messages, stream: true, temperature: temperature == null ? 0.7 : temperature };
    if (maxTokens) request.max_tokens = maxTokens;
    if (tools && tools.length) request.tools = tools;
    const stream = await eng.chat.completions.create(request);
    const toolCalls = [];
    let usage = null;
    for await (const chunk of stream) {
      if (cancelFlag && cancelFlag.cancelled) {
        try { eng.interruptGenerate(); } catch { /* done */ }
        break;
      }
      const choice = chunk && chunk.choices && chunk.choices[0];
      const delta = (choice && choice.delta) || {};
      if (chunk && chunk.usage) usage = chunk.usage;
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : toolCalls.length;
          if (!toolCalls[idx]) toolCalls[idx] = { id: tc.id || '', name: '', argsText: '' };
          if (tc.id) toolCalls[idx].id = tc.id;
          if (tc.function && tc.function.name) toolCalls[idx].name += tc.function.name;
          if (tc.function && tc.function.arguments) toolCalls[idx].argsText += tc.function.arguments;
        }
      }
      if (delta.content && onChunk) onChunk({ content: delta.content });
    }
    const calls = toolCalls.filter(Boolean).map((c) => {
      let args = {};
      try { args = JSON.parse(c.argsText || '{}'); } catch { args = {}; }
      return { id: c.id, name: c.name, args };
    }).filter((c) => c.name);
    return { toolCalls: calls, usage };
  }
  function interrupt() {
    if (engine) { try { engine.interruptGenerate(); } catch { /* done */ } }
  }
  return { probe, hasModel, deleteModel, loadModel, chat, interrupt, currentLoaded };
})();
