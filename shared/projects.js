(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const PROJECT_COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'];
  const PROJECT_ICONS = ['cube', 'code', 'file', 'brain', 'globe', 'spark', 'image', 'bolt', 'game', 'folder', 'book', 'camera'];
  const KNOWLEDGE_CAP = 12000; // characters injected per chat

  function validateProjects(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw.slice(0, 100)) {
      if (!p || typeof p !== 'object') continue;
      if (typeof p.id !== 'string' || !p.id) continue;
      const knowledge = [];
      if (Array.isArray(p.knowledge)) {
        for (const k of p.knowledge.slice(0, 30)) {
          if (!k || typeof k !== 'object' || typeof k.name !== 'string' || typeof k.text !== 'string') continue;
          knowledge.push({ name: k.name.slice(0, 200), text: k.text.slice(0, 120000) });
        }
      }
      out.push({
        id: p.id.slice(0, 80),
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 80) : 'Untitled project',
        color: PROJECT_COLORS.includes(p.color) ? p.color : 'violet',
        icon: PROJECT_ICONS.includes(p.icon) ? p.icon : 'cube',
        instructions: typeof p.instructions === 'string' ? p.instructions.slice(0, 8000) : '',
        knowledge,
        linkedFolder: typeof p.linkedFolder === 'string' && !p.linkedFolder.includes('\0') ? p.linkedFolder.slice(0, 1000) : '',
        createdAt: Number(p.createdAt) || Date.now(),
        updatedAt: Number(p.updatedAt) || Date.now()
      });
    }
    return out;
  }
  // System-context block for a project's chats: instructions + knowledge files.
  function formatProjectContext(project, cap) {
    if (!project) return '';
    const limit = Number(cap) > 0 ? Number(cap) : KNOWLEDGE_CAP;
    const parts = [];
    if (project.instructions && project.instructions.trim()) {
      parts.push('Project instructions for "' + project.name + '" (follow these for this chat):\n' + project.instructions.trim());
    }
    let used = parts.join('\n\n').length;
    let truncated = false;
    for (const file of project.knowledge || []) {
      const block = '--- Project knowledge file: ' + file.name + ' ---\n' + file.text + '\n--- End of ' + file.name + ' ---';
      if (used + block.length > limit) {
        const room = limit - used - 200;
        if (room > 400) {
          parts.push(block.slice(0, room) + '\n… (knowledge file truncated to fit — ask the user if you need the rest)');
        }
        truncated = true;
        break;
      }
      parts.push(block);
      used += block.length + 2;
    }
    if (truncated && parts.length && !/truncated/.test(parts[parts.length - 1])) {
      parts.push('(Some project knowledge was left out to keep this short.)');
    }
    return parts.join('\n\n');
  }
  function validatePrompts(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw.slice(0, 200)) {
      if (!p || typeof p !== 'object') continue;
      const title = typeof p.title === 'string' ? p.title.trim().slice(0, 100) : '';
      const text = typeof p.text === 'string' ? p.text.slice(0, 8000) : '';
      if (!title || !text.trim()) continue;
      out.push({
        id: typeof p.id === 'string' && p.id ? p.id.slice(0, 80) : 'prompt-' + out.length,
        title, text,
        createdAt: Number(p.createdAt) || Date.now()
      });
    }
    return out;
  }
  const BUILTIN_PROMPTS = [
    { id: 'builtin-explain', title: 'Explain simply', text: 'Explain this simply, like I am smart but new to the topic. Use a short example:\n\n' },
    { id: 'builtin-summarize', title: 'Summarize', text: 'Summarize the following in a few clear bullet points, keeping the important numbers and names:\n\n' },
    { id: 'builtin-code-review', title: 'Review my code', text: 'Review this code. Point out bugs, edge cases and simpler ways to write it. Do not rewrite everything unless needed:\n\n' },
    { id: 'builtin-plan', title: 'Make a plan', text: 'Make a step-by-step plan for this goal. Keep each step small and say what could go wrong:\n\n' }
  ];
  return { PROJECT_COLORS, PROJECT_ICONS, KNOWLEDGE_CAP, validateProjects, formatProjectContext, validatePrompts, BUILTIN_PROMPTS };
});
