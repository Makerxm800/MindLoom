(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Built-in models: run inside MindLoom itself via WebLLM (MLC) on WebGPU —
  // no Ollama, no other app, no account. Model ids are exact WebLLM prebuilt
  // ids (verified against @mlc-ai/web-llm 0.2.89 prebuiltAppConfig).
  // Capabilities are honest per model: vision only where the engine really
  // supports image input, tools only for WebLLM function-calling models.
  const BUILTIN_MODELS = [
    { id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', label: 'SmolLM2 360M', sizeGB: 0.4, vramGB: 0.4, caps: [],
      blurb: 'Tiny and very fast. Basic chat on almost any computer with WebGPU. Not smart — just quick.',
      note: 'Text only. No image understanding, no deep thinking, no Agent tools.' },
    { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', label: 'Llama 3.2 1B', sizeGB: 0.9, vramGB: 0.9, caps: [],
      blurb: 'Small, friendly everyday chat model from Meta. Good first built-in download.',
      note: 'Text only. No image understanding, no deep thinking, no Agent tools.' },
    { id: 'Qwen3-1.7B-q4f16_1-MLC', label: 'Qwen3 1.7B', sizeGB: 1.2, vramGB: 2.0, caps: ['thinking'],
      blurb: 'Small model that can think step by step before answering.',
      note: 'Text only, with deep thinking. No image understanding, no Agent tools.' },
    { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', label: 'Llama 3.2 3B', sizeGB: 1.9, vramGB: 2.3, caps: [],
      blurb: 'Stronger everyday chat and writing than the 1B, still light.',
      note: 'Text only. No image understanding, no deep thinking, no Agent tools.' },
    { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', label: 'Qwen2.5 3B', sizeGB: 2.0, vramGB: 2.5, caps: ['code'],
      blurb: 'Good small model for code help and instructions in many languages.',
      note: 'Text only. No image understanding, no deep thinking, no Agent tools in MindLoom.' },
    { id: 'Qwen3-4B-q4f16_1-MLC', label: 'Qwen3 4B', sizeGB: 2.6, vramGB: 3.4, caps: ['thinking'], recommended: true,
      blurb: 'Recommended built-in AI: strong chat with deep thinking, fully inside MindLoom.',
      note: 'Text only, with deep thinking. For images use Phi-3.5 Vision below or the Ollama default AI. No Agent tools.' },
    { id: 'Phi-3.5-vision-instruct-q4f16_1-MLC', label: 'Phi-3.5 Vision', sizeGB: 3.6, vramGB: 4.5, caps: ['vision'],
      blurb: 'Microsoft vision model — the built-in model that can see attached images.',
      note: 'Sees images. No deep thinking, no Agent tools. Shorter memory (4K context).' },
    { id: 'Hermes-3-Llama-3.1-8B-q4f16_1-MLC', label: 'Hermes 3 Llama 8B', sizeGB: 4.3, vramGB: 4.9, caps: ['tools'],
      blurb: 'The built-in model that supports Agent tools (function calling) inside MindLoom.',
      note: 'Text only, with Agent tool support. No image understanding, no deep thinking.' },
    { id: 'DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC', label: 'DeepSeek-R1 7B', sizeGB: 4.4, vramGB: 5.1, caps: ['thinking'],
      blurb: 'Reasoning specialist — maths, logic and step-by-step problems. Always thinks first.',
      note: 'Text only, always reasons before answering. No image understanding, no Agent tools.' },
    { id: 'Qwen3-8B-q4f16_1-MLC', label: 'Qwen3 8B', sizeGB: 4.9, vramGB: 5.7, caps: ['thinking'],
      blurb: 'The strongest built-in chat model here, with deep thinking. Needs a good GPU.',
      note: 'Text only, with deep thinking. No image understanding, no Agent tools.' }
  ];
  function builtinModelById(id) { return BUILTIN_MODELS.find((m) => m.id === id) || null; }
  function builtinCaps(id) { const m = builtinModelById(id); return m ? m.caps.slice() : []; }

  // Persisted built-in state: which models the user downloaded (hint; the
  // engine cache is the source of truth and is re-checked), the chosen
  // built-in model, and whether it is the overall default AI.
  function validateBuiltinStore(raw) {
    const out = { downloaded: [], currentModel: '', isDefault: false };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (Array.isArray(raw.downloaded)) {
      out.downloaded = [...new Set(raw.downloaded.filter((id) => builtinModelById(id)))].slice(0, 30);
    }
    if (builtinModelById(raw.currentModel)) out.currentModel = raw.currentModel;
    else if (out.downloaded.length) out.currentModel = out.downloaded[0];
    out.isDefault = raw.isDefault === true && !!out.currentModel;
    return out;
  }

  // Download/load state machine (pure, so it is unit-testable without WebGPU).
  // states: idle -> downloading -> loading -> ready | error | cancelling -> idle
  function builtinDownloadReducer(state, event) {
    const s = state && typeof state === 'object' ? state : { status: 'idle', progress: 0, text: '', error: '' };
    const e = event || {};
    switch (e.type) {
      case 'start':
        if (s.status === 'downloading' || s.status === 'loading') return s;
        return { status: 'downloading', progress: 0, text: 'Starting download…', error: '' };
      case 'progress': {
        if (s.status !== 'downloading' && s.status !== 'loading') return s;
        const p = Math.min(1, Math.max(0, Number(e.progress) || 0));
        const text = String(e.text || '');
        // WebLLM reports fetch progress, then shader/loading progress.
        const loading = /loading|shader|compil|initializ|gpu/i.test(text) || p >= 0.999;
        return { status: loading ? 'loading' : 'downloading', progress: Math.max(s.progress, p), text: text || s.text, error: '' };
      }
      case 'ready':
        return { status: 'ready', progress: 1, text: 'Ready', error: '' };
      case 'cancel':
        if (s.status === 'downloading' || s.status === 'loading') {
          return { status: 'cancelling', progress: s.progress, text: 'Cancelling…', error: '' };
        }
        return s;
      case 'cancelled':
        return { status: 'idle', progress: 0, text: '', error: '' };
      case 'error':
        return { status: 'error', progress: s.progress || 0, text: '', error: String(e.error || 'Download failed.') };
      case 'reset':
        return { status: 'idle', progress: 0, text: '', error: '' };
      default:
        return s;
    }
  }
  function builtinIsBusy(state) {
    return !!state && (state.status === 'downloading' || state.status === 'loading' || state.status === 'cancelling');
  }

  // Split a streamed reply into thinking vs answer. Qwen3 / DeepSeek-R1 emit
  // <think>…</think> inline; this splitter is incremental (feed chunks, get
  // {thinking, content} deltas) and tolerates tags split across chunks.
  function createThinkSplitter() {
    let mode = 'start'; // start (maybe <think>) | thinking | content
    let buf = '';
    function feed(chunk) {
      buf += String(chunk || '');
      let thinking = '', content = '';
      for (;;) {
        if (mode === 'start') {
          const trimmed = buf.replace(/^\s+/, '');
          if (trimmed.startsWith('<think>')) {
            mode = 'thinking';
            buf = trimmed.slice('<think>'.length);
            continue;
          }
          if (trimmed.length < '<think>'.length && '<think>'.startsWith(trimmed)) break; // wait for more
          mode = 'content';
          continue;
        }
        if (mode === 'thinking') {
          const end = buf.indexOf('</think>');
          if (end >= 0) {
            thinking += buf.slice(0, end);
            buf = buf.slice(end + '</think>'.length).replace(/^\s+/, '');
            mode = 'content';
            continue;
          }
          // Hold back a possible partial closing tag.
          const keep = Math.min(buf.length, '</think>'.length - 1);
          const partial = buf.slice(buf.length - keep);
          let hold = 0;
          for (let i = keep; i > 0; i--) {
            if ('</think>'.startsWith(buf.slice(buf.length - i))) { hold = i; break; }
          }
          void partial;
          thinking += buf.slice(0, buf.length - hold);
          buf = buf.slice(buf.length - hold);
          break;
        }
        content += buf;
        buf = '';
        break;
      }
      return { thinking, content };
    }
    function flush() {
      const rest = buf;
      buf = '';
      if (mode === 'thinking') return { thinking: rest, content: '' };
      return { thinking: '', content: rest };
    }
    return { feed, flush };
  }

  // Friendly explanation when the built-in engine cannot run here.
  function builtinUnavailableReason(probe) {
    if (!probe || probe.ok) return '';
    if (probe.reason === 'no-webgpu') {
      return 'Built-in models need WebGPU, which this computer/browser engine does not provide. ' +
        'Your Ollama AI still works (it runs on CPU/GPU through Ollama) — use that, or try updating your graphics driver.';
    }
    if (probe.reason === 'no-adapter') {
      return 'WebGPU is present but no usable GPU adapter was found, so built-in models cannot start here. ' +
        'Your Ollama AI still works — use that instead.';
    }
    if (probe.reason === 'no-f16') {
      return 'Your GPU does not support the shader-f16 feature these built-in models need. ' +
        'Your Ollama AI still works — use that instead.';
    }
    return 'The built-in engine could not start on this computer. Your Ollama AI still works — use that instead.';
  }

  return {
    BUILTIN_MODELS, builtinModelById, builtinCaps, validateBuiltinStore,
    builtinDownloadReducer, builtinIsBusy, createThinkSplitter, builtinUnavailableReason
  };
});
