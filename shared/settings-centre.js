(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Settings centre: one full-screen place with a left nav. Cards built by
  // the renderer are assigned to sections by title (CARD_SECTIONS), so every
  // existing setting keeps working — it just lives in the right section.
  const SETTINGS_SECTIONS = [
    { id: 'assistant', label: 'Assistant', icon: 'spark', blurb: 'Name, personality and how your AI answers.' },
    { id: 'models', label: 'Models & Providers', icon: 'cube', blurb: 'Default model, Ollama, built-in models and optional providers.' },
    { id: 'agent', label: 'Agent', icon: 'tool', blurb: 'Tools, folders, commands and confirmations.' },
    { id: 'browser', label: 'Browser', icon: 'globe', blurb: 'Built-in browser panel, search engine and homepage.' },
    { id: 'connectors', label: 'Connectors', icon: 'plug', blurb: 'Google, GitHub, Notion, Slack, Discord, Roblox and MCP tools.' },
    { id: 'skills', label: 'Skills', icon: 'book', blurb: 'Instruction packs you can turn on per chat.' },
    { id: 'memory', label: 'Memory', icon: 'brain', blurb: 'Things MindLoom remembers, artifacts and saved prompts.' },
    { id: 'appearance', label: 'Appearance', icon: 'eye', blurb: 'Theme, accent colour, text size and motion.' },
    { id: 'voice', label: 'Voice', icon: 'speaker', blurb: 'Read-aloud voice and speed.' },
    { id: 'updates', label: 'Updates', icon: 'refresh', blurb: 'Check for a newer MindLoom.' },
    { id: 'about', label: 'About', icon: 'layers', blurb: 'Version, privacy and reset.' }
  ];
  const CARD_SECTIONS = {
    'Your assistant': 'assistant',
    'AI behaviour': 'assistant',
    'Model & Ollama': 'models',
    'Built-in models': 'models',
    'Providers': 'models',
    'Agent mode': 'agent',
    'Built-in browser': 'browser',
    'Connectors': 'connectors',
    'Skills': 'skills',
    'Assistant extras': 'memory',
    'Appearance': 'appearance',
    'Voice': 'voice',
    'Software updates': 'updates',
    'About MindLoom': 'about',
    'Reset': 'about'
  };
  function sectionForCard(title) { return CARD_SECTIONS[String(title || '').trim()] || 'assistant'; }
  function sectionById(id) { return SETTINGS_SECTIONS.find((s) => s.id === id) || SETTINGS_SECTIONS[0]; }
  // Search index entries: {title, section, keywords}. Renderer builds these
  // from the live DOM; this pure filter ranks exact/prefix matches first.
  function searchSettings(index, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const scored = [];
    for (const entry of index || []) {
      const title = String(entry.title || '').toLowerCase();
      const hay = (title + ' ' + String(entry.keywords || '')).toLowerCase();
      if (!hay.includes(q)) continue;
      let score = 3;
      if (title === q) score = 0;
      else if (title.startsWith(q)) score = 1;
      else if (title.includes(q)) score = 2;
      scored.push({ entry, score });
    }
    return scored.sort((a, b) => a.score - b.score || a.entry.title.localeCompare(b.entry.title))
      .slice(0, 30).map((s) => s.entry);
  }
  return { SETTINGS_SECTIONS, CARD_SECTIONS, sectionForCard, sectionById, searchSettings };
});
