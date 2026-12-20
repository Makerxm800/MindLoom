(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEFAULT_MODEL = 'qwen3-vl:4b';
  // Sizes are the Ollama library download sizes (approx. where marked).
  // Capabilities are only listed where the model really supports them.
  const CATALOG = [
    { name: 'qwen3-vl:4b', label: 'Qwen3-VL 4B', sizeGB: 3.3, approx: false, caps: ['vision', 'thinking', 'tools'], blurb: 'The MindLoom default. Sees images, thinks deeply, chats and helps with everyday tasks.', ram: '8 GB RAM or more', isDefault: true },
    { name: 'qwen3-vl:2b', label: 'Qwen3-VL 2B', sizeGB: 1.9, approx: false, caps: ['vision', 'thinking', 'tools'], blurb: 'Smaller and faster vision model for lighter laptops.', ram: '4 GB RAM or more' },
    { name: 'qwen3-vl:8b', label: 'Qwen3-VL 8B', sizeGB: 6.2, approx: false, caps: ['vision', 'thinking', 'tools'], blurb: 'Stronger vision and reasoning if your computer can handle it.', ram: '16 GB RAM recommended' },
    { name: 'qwen3:4b', label: 'Qwen3 4B', sizeGB: 2.5, approx: true, caps: ['thinking', 'tools'], blurb: 'Fast text model with deep thinking. No image understanding.', ram: '8 GB RAM or more' },
    { name: 'qwen3:8b', label: 'Qwen3 8B', sizeGB: 5.2, approx: true, caps: ['thinking', 'tools'], blurb: 'Bigger text model with deep thinking. No image understanding.', ram: '16 GB RAM recommended' },
    { name: 'deepseek-r1:7b', label: 'DeepSeek-R1 7B', sizeGB: 4.7, approx: true, caps: ['thinking'], blurb: 'Reasoning specialist — maths, logic and step-by-step problems.', ram: '16 GB RAM recommended' },
    { name: 'llama3.1:8b', label: 'Llama 3.1 8B', sizeGB: 4.9, approx: true, caps: ['tools'], blurb: 'Well-rounded general chat model from Meta.', ram: '16 GB RAM recommended' },
    { name: 'gemma3:4b', label: 'Gemma 3 4B', sizeGB: 3.3, approx: true, caps: ['vision'], blurb: 'Google vision model, good with images and many languages.', ram: '8 GB RAM or more' },
    { name: 'qwen2.5-coder:7b', label: 'Qwen2.5-Coder 7B', sizeGB: 4.7, approx: true, caps: ['code', 'tools'], blurb: 'Built for writing and fixing code.', ram: '16 GB RAM recommended' },
    { name: 'mistral:7b', label: 'Mistral 7B', sizeGB: 4.1, approx: true, caps: ['tools'], blurb: 'Quick, capable everyday chat model.', ram: '16 GB RAM recommended' },
    { name: 'phi4:14b', label: 'Phi-4 14B', sizeGB: 9.1, approx: true, caps: [], blurb: 'Microsoft reasoning model. Needs a strong computer.', ram: '32 GB RAM recommended' }
  ];
  function catalogEntry(name) {
    return CATALOG.find((m) => m.name === name) || null;
  }
  // Name-based capability guess, used only when /api/show gives no answer.
  function guessCaps(name) {
    const n = String(name || '').toLowerCase();
    const entry = catalogEntry(n);
    if (entry) return entry.caps.slice();
    const caps = [];
    if (/vl|vision|llava|gemma3|moondream|minicpm-v|bakllava/.test(n)) caps.push('vision');
    if (/qwen3|deepseek-r1|qwq|thinking|gpt-oss/.test(n)) caps.push('thinking');
    if (/coder|code/.test(n)) caps.push('code');
    return caps;
  }
  function formatBytes(bytes) {
    const b = Number(bytes);
    if (!Number.isFinite(b) || b <= 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = b, i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    return (v >= 100 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
  }
  return { DEFAULT_MODEL, CATALOG, catalogEntry, guessCaps, formatBytes };
});
