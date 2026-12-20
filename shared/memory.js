(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_MEMORIES = 200;
  const MAX_MEMORY_LEN = 500;
  const INJECT_CAP = 4000; // characters of memory context sent to the model

  function cleanText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_LEN);
  }
  // Validate anything loaded from storage; corrupt data is dropped, never trusted.
  function validateMemories(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const m of raw.slice(0, MAX_MEMORIES)) {
      if (!m || typeof m !== 'object') continue;
      const text = cleanText(m.text);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: typeof m.id === 'string' && m.id ? m.id.slice(0, 80) : 'mem-' + out.length,
        text,
        createdAt: Number(m.createdAt) || Date.now(),
        updatedAt: Number(m.updatedAt) || Number(m.createdAt) || Date.now()
      });
    }
    return out;
  }
  // "remember that ...", "remember: ...", "please remember ..." /
  // "forget ...", "forget that ..." — whole message must be the command.
  function parseMemoryCommand(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    let m = text.match(/^(?:please\s+)?remember(?:\s+that)?\s*[:,-]?\s+(.+)$/i) ||
            text.match(/^remember\s*:\s*(.+)$/i);
    if (m) {
      const value = cleanText(m[1].replace(/[.!\s]+$/, ''));
      // "remember to buy milk" is a reminder request, not a fact to store as-is;
      // still store it — the user explicitly said remember. Keep it simple/honest.
      if (value) return { action: 'remember', text: value };
      return null;
    }
    m = text.match(/^(?:please\s+)?forget(?:\s+that|\s+about)?\s*[:,-]?\s+(.+)$/i);
    if (m) {
      const value = cleanText(m[1].replace(/[.!\s]+$/, ''));
      if (value) return { action: 'forget', text: value };
    }
    return null;
  }
  function normalize(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // Best match for a forget query: exact/contained first, then word overlap.
  function findMemoryMatch(memories, query) {
    const q = normalize(query);
    if (!q || !Array.isArray(memories) || !memories.length) return null;
    let best = null;
    let bestScore = 0;
    const qWords = new Set(q.split(' ').filter((w) => w.length > 2));
    for (const mem of memories) {
      const t = normalize(mem.text);
      let score = 0;
      if (t === q) score = 100;
      else if (t.includes(q) || q.includes(t)) score = 80;
      else {
        const words = t.split(' ').filter((w) => w.length > 2);
        const hits = words.filter((w) => qWords.has(w)).length;
        if (hits) score = Math.round((hits / Math.max(words.length, qWords.size)) * 60);
      }
      if (score > bestScore) { bestScore = score; best = mem; }
    }
    return bestScore >= 30 ? best : null;
  }
  // System-context block injected for every provider when memory is on.
  function formatMemoryContext(memories, cap) {
    const list = validateMemories(memories);
    if (!list.length) return '';
    const limit = Number(cap) > 0 ? Number(cap) : INJECT_CAP;
    const lines = [
      'Things the user asked you to remember about them (saved locally in MindLoom). ' +
      'Use them naturally when relevant; do not recite this list unprompted, and if the user ' +
      'corrects one, trust the correction over this list:'
    ];
    let used = lines[0].length;
    let included = 0;
    for (const mem of list) {
      const line = '- ' + mem.text;
      if (used + line.length + 1 > limit) break;
      lines.push(line);
      used += line.length + 1;
      included++;
    }
    if (included < list.length) {
      lines.push('(' + (list.length - included) + ' more saved memories were left out to keep this short.)');
    }
    return lines.join('\n');
  }
  return { MAX_MEMORIES, MAX_MEMORY_LEN, INJECT_CAP, cleanText, validateMemories, parseMemoryCommand, findMemoryMatch, formatMemoryContext };
});
