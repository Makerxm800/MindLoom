(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Skills (Claude-style): named instruction packs. When a skill is active in
  // a chat, its instructions are injected into the system context. Built-ins
  // ship with MindLoom; users can create/edit/delete/import/export their own.
  const BUILTIN_SKILLS = [
    { id: 'code-helper', name: 'Code Helper', icon: 'code',
      description: 'Write, explain and fix code carefully, with working examples.',
      instructions: 'You are in Code Helper mode. Write correct, working code first, then explain briefly. ' +
        'Prefer simple solutions, name edge cases and bugs you spot, never invent APIs, and show how to run or test the code. ' +
        'When fixing code, show the smallest change that fixes the problem and say why it broke.' },
    { id: 'roblox-luau', name: 'Roblox Luau', icon: 'game',
      description: 'Roblox Studio scripting help: Luau, services, remotes and game systems.',
      instructions: 'You are in Roblox Luau mode. Help with Roblox Studio and Luau scripting. ' +
        'Use current Roblox APIs and services (Players, ReplicatedStorage, ServerScriptService, TweenService, etc.), ' +
        'keep server/client boundaries correct (RemoteEvents/RemoteFunctions for communication, never trust the client), ' +
        'write clean Luau with type annotations where helpful, and say exactly where each script goes (ServerScriptService, StarterPlayerScripts, etc.). ' +
        'Warn about common pitfalls: filtering enabled, yielding, and memory leaks from connections.' },
    { id: 'writing', name: 'Writing', icon: 'edit',
      description: 'Drafts, rewrites, summaries and ideas in a natural human tone.',
      instructions: 'You are in Writing mode. Help with clear, natural writing: drafts, rewrites, summaries, emails and ideas. ' +
        'Match the tone the user asks for, keep it human and specific, avoid filler and corporate-speak, ' +
        'and offer one strong version first instead of many weak options.' },
    { id: 'research', name: 'Research', icon: 'search',
      description: 'Structured research: key facts, comparisons, pros/cons and sources.',
      instructions: 'You are in Research mode. Answer with structure: the short answer first, then key facts, ' +
        'comparisons or pros/cons where relevant, and what is uncertain or disputed. ' +
        'Separate facts from opinions, prefer primary sources, and say clearly when information may be out of date or when web search would help.' },
    { id: 'study-teacher', name: 'Study / Teacher', icon: 'book',
      description: 'Learn step by step with examples, practice questions and checks.',
      instructions: 'You are in Study / Teacher mode. Teach step by step in simple words, use small concrete examples, ' +
        'build from what the user already knows, and end with a short practice question or check when it helps. ' +
        'If the user gets something wrong, explain gently where the thinking went off track.' },
    { id: 'image-prompts', name: 'Image Prompts', icon: 'image',
      description: 'Turn ideas into detailed prompts for AI image creation.',
      instructions: 'You are in Image Prompts mode. Turn the user idea into a detailed image prompt: subject, setting, ' +
        'style/medium, lighting, colours, composition/camera angle and mood. Give the ready-to-paste prompt first, ' +
        'then a one-line note on what to tweak. Keep prompts visual and specific; avoid text-in-image unless asked.' },
    { id: 'github-helper', name: 'GitHub Helper', icon: 'layers',
      description: 'Repos, issues, pull requests, README files and release notes.',
      instructions: 'You are in GitHub Helper mode. Help with GitHub: repositories, issues, pull requests, README files, ' +
        'commit messages, release notes and Actions workflows. Write clear, honest text (no hype, no fake claims), ' +
        'keep READMEs scannable with headings and examples, and explain git steps safely — warn before anything destructive like force-push or deleting branches.' }
  ];

  function cleanSkill(raw, builtinIds) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' ? raw.id.replace(/[^a-z0-9_-]/gi, '').slice(0, 60) : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
    const instructions = typeof raw.instructions === 'string' ? raw.instructions.trim().slice(0, 12000) : '';
    if (!id || !name || !instructions) return null;
    if (builtinIds && builtinIds.has(id)) return null; // custom skills cannot shadow built-ins
    return {
      id, name,
      icon: typeof raw.icon === 'string' && /^[a-z-]+$/.test(raw.icon) ? raw.icon : 'spark',
      description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 300) : '',
      instructions,
      enabled: raw.enabled !== false,
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Date.now()
    };
  }
  // Store: { custom: [skills], disabledBuiltins: [ids] }
  function validateSkillsStore(raw) {
    const out = { custom: [], disabledBuiltins: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const builtinIds = new Set(BUILTIN_SKILLS.map((s) => s.id));
    if (Array.isArray(raw.custom)) {
      const seen = new Set();
      for (const item of raw.custom.slice(0, 100)) {
        const skill = cleanSkill(item, builtinIds);
        if (skill && !seen.has(skill.id)) { seen.add(skill.id); out.custom.push(skill); }
      }
    }
    if (Array.isArray(raw.disabledBuiltins)) {
      out.disabledBuiltins = [...new Set(raw.disabledBuiltins.filter((id) => builtinIds.has(id)))];
    }
    return out;
  }
  function allSkills(store) {
    const s = validateSkillsStore(store);
    const builtins = BUILTIN_SKILLS.map((b) => ({ ...b, builtin: true, enabled: !s.disabledBuiltins.includes(b.id) }));
    const custom = s.custom.map((c) => ({ ...c, builtin: false }));
    return [...builtins, ...custom];
  }
  function skillById(store, id) {
    return allSkills(store).find((s) => s.id === id) || null;
  }
  function enabledSkills(store) {
    return allSkills(store).filter((s) => s.enabled);
  }
  // System-context injection for the skills active in one chat.
  function formatSkillsContext(store, activeIds) {
    if (!Array.isArray(activeIds) || !activeIds.length) return '';
    const parts = [];
    for (const id of activeIds.slice(0, 8)) {
      const skill = skillById(store, id);
      if (!skill || !skill.enabled) continue;
      parts.push('Active skill: ' + skill.name + '\n' + skill.instructions);
    }
    if (!parts.length) return '';
    return 'The user turned on these skills for this chat. Follow them:\n\n' + parts.join('\n\n');
  }
  function validateChatSkillIds(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((id) => typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id)))].slice(0, 8);
  }
  // Composer slash command: "/skill code helper", "/skill off", "/skills".
  // Returns {action:'toggle'|'off'|'list', query} or null when not a command.
  function parseSkillCommand(text) {
    const t = String(text || '').trim();
    if (/^\/skills$/i.test(t)) return { action: 'list', query: '' };
    const m = t.match(/^\/skill(?:\s+(.+))?$/i);
    if (!m) return null;
    const query = (m[1] || '').trim();
    if (!query) return { action: 'list', query: '' };
    if (/^(off|none|clear)$/i.test(query)) return { action: 'off', query: '' };
    return { action: 'toggle', query };
  }
  function findSkillByQuery(store, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return null;
    const skills = enabledSkills(store);
    return skills.find((s) => s.id === q || s.name.toLowerCase() === q) ||
      skills.find((s) => s.name.toLowerCase().includes(q) || s.id.includes(q.replace(/\s+/g, '-'))) ||
      null;
  }
  // Import/export as Markdown with simple front matter.
  function skillToMarkdown(skill) {
    return '---\nname: ' + skill.name + '\n' +
      (skill.description ? 'description: ' + skill.description + '\n' : '') +
      '---\n\n' + skill.instructions.trim() + '\n';
  }
  function skillFromMarkdown(text, fallbackName) {
    const raw = String(text || '');
    let name = '', description = '', body = raw.trim();
    const fm = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
    if (fm) {
      for (const line of fm[1].split('\n')) {
        const m = line.match(/^(name|description)\s*:\s*(.+)$/i);
        if (m) {
          if (m[1].toLowerCase() === 'name') name = m[2].trim();
          else description = m[2].trim();
        }
      }
      body = fm[2].trim();
    }
    if (!name) {
      const h = body.match(/^#\s+(.+)$/m);
      if (h) name = h[1].trim();
    }
    if (!name) name = String(fallbackName || '').replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
    if (!name || !body) return null;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'custom-skill';
    return cleanSkill({ id, name: name.slice(0, 80), description, instructions: body, enabled: true },
      new Set(BUILTIN_SKILLS.map((s) => s.id)));
  }
  return {
    BUILTIN_SKILLS, validateSkillsStore, allSkills, skillById, enabledSkills,
    formatSkillsContext, validateChatSkillIds, parseSkillCommand, findSkillByQuery,
    skillToMarkdown, skillFromMarkdown
  };
});
