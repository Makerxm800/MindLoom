(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SYSTEM_PRESETS = {
    default: 'You are a helpful, friendly AI assistant running locally in MindLoom. Answer clearly and honestly. If you are not sure, say so instead of making things up.',
    coder: 'You are an expert programming assistant running locally in MindLoom. Give correct, working code with brief explanations. Prefer simple solutions, point out bugs and edge cases, and never invent APIs.',
    teacher: 'You are a patient teacher running locally in MindLoom. Explain step by step in simple words, use small examples, and check understanding with a short question at the end when it helps.',
    writer: 'You are a writing assistant running locally in MindLoom. Help with clear, natural writing: drafts, rewrites, summaries and ideas. Match the tone the user asks for and keep it human.',
    custom: ''
  };
  const DEFAULT_SETTINGS = {
    assistantName: 'Free AI Assistant',
    systemPreset: 'default',
    systemPrompt: SYSTEM_PRESETS.default,
    temperature: 0.7,
    numCtx: 8192,
    thinkDefault: true,
    effort: 'balanced',
    webSearchDefault: false,
    defaultModel: 'qwen3-vl:4b',
    ollamaHost: 'http://localhost:11434',
    keepAlive: '10m',
    theme: 'dark',
    accent: 'violet',
    fontSize: 'normal',
    calmMotion: false,
    ttsVoice: '',
    ttsRate: 1,
    autoCheckUpdates: true,
    onboarded: false,
    activeProvider: 'ollama',
    providerConfigs: {},
    memoryEnabled: true,
    agentEnabled: false,
    agentAllowedFolders: [],
    screenshotConfirm: true,
    agentProjectFolder: '',
    allowCommands: true,
    agentBrowserEnabled: true,
    searchEngine: 'duckduckgo',
    browserHomepage: '',
    artifactsEnabled: true,
    savedPromptsEnabled: true,
    agentModeAvailable: true,
    agentToolsFilesRead: true,
    agentToolsFilesWrite: true,
    agentScreenshots: true,
    agentClipboard: true,
    agentOpenAppsLinks: true,
    confirmReadsOutsideProject: false,
    maxAgentSteps: 8
  };
  const ACCENTS = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'];
  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
  function str(v, fallback, maxLen) {
    if (typeof v !== 'string') return fallback;
    const s = v.slice(0, maxLen || 4000);
    return s;
  }
  // Validate anything loaded from storage; corrupt data falls back to defaults.
  function validateSettings(raw) {
    const d = DEFAULT_SETTINGS;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return Object.assign({}, d);
    const s = {};
    s.assistantName = str(raw.assistantName, d.assistantName, 60).trim() || d.assistantName;
    s.systemPreset = Object.prototype.hasOwnProperty.call(SYSTEM_PRESETS, raw.systemPreset) ? raw.systemPreset : d.systemPreset;
    s.systemPrompt = str(raw.systemPrompt, SYSTEM_PRESETS[s.systemPreset] || d.systemPrompt, 8000);
    s.temperature = clampNum(raw.temperature, 0, 2, d.temperature);
    s.numCtx = Math.round(clampNum(raw.numCtx, 512, 262144, d.numCtx));
    s.thinkDefault = typeof raw.thinkDefault === 'boolean' ? raw.thinkDefault : d.thinkDefault;
    s.effort = ['fast','balanced','deep'].includes(raw.effort) ? raw.effort : d.effort;
    s.webSearchDefault = typeof raw.webSearchDefault === 'boolean' ? raw.webSearchDefault : d.webSearchDefault;
    s.defaultModel = str(raw.defaultModel, d.defaultModel, 120).trim() || d.defaultModel;
    s.ollamaHost = str(raw.ollamaHost, d.ollamaHost, 300).trim().replace(/\/+$/, '') || d.ollamaHost;
    if (!/^https?:\/\/[^\s]+$/.test(s.ollamaHost)) s.ollamaHost = d.ollamaHost;
    s.keepAlive = str(raw.keepAlive, d.keepAlive, 20).trim() || d.keepAlive;
    s.theme = ['dark', 'light', 'system'].includes(raw.theme) ? raw.theme : d.theme;
    s.accent = ACCENTS.includes(raw.accent) ? raw.accent : d.accent;
    s.fontSize = ['small', 'normal', 'large'].includes(raw.fontSize) ? raw.fontSize : d.fontSize;
    s.calmMotion = typeof raw.calmMotion === 'boolean' ? raw.calmMotion : d.calmMotion;
    s.ttsVoice = str(raw.ttsVoice, d.ttsVoice, 200);
    s.ttsRate = clampNum(raw.ttsRate, 0.5, 2, d.ttsRate);
    s.autoCheckUpdates = typeof raw.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : d.autoCheckUpdates;
    s.onboarded = raw.onboarded === true;
    s.memoryEnabled = typeof raw.memoryEnabled === 'boolean' ? raw.memoryEnabled : d.memoryEnabled;
    // Agent actions are opt-in (safer default); consequential tools still confirm.
    s.agentEnabled = typeof raw.agentEnabled === 'boolean' ? raw.agentEnabled : d.agentEnabled;
    s.screenshotConfirm = typeof raw.screenshotConfirm === 'boolean' ? raw.screenshotConfirm : d.screenshotConfirm;
    s.agentProjectFolder = typeof raw.agentProjectFolder === 'string' && !raw.agentProjectFolder.includes('\0') ? raw.agentProjectFolder.slice(0, 1000) : '';
    s.allowCommands = typeof raw.allowCommands === 'boolean' ? raw.allowCommands : d.allowCommands;
    s.agentBrowserEnabled = typeof raw.agentBrowserEnabled === 'boolean' ? raw.agentBrowserEnabled : d.agentBrowserEnabled;
    s.searchEngine = ['duckduckgo', 'bing', 'google'].includes(raw.searchEngine) ? raw.searchEngine : d.searchEngine;
    s.browserHomepage = typeof raw.browserHomepage === 'string' && /^https?:\/\/[^\s]+$/.test(raw.browserHomepage.trim())
      ? raw.browserHomepage.trim().slice(0, 1000) : '';
    for (const k of ['artifactsEnabled','savedPromptsEnabled','agentModeAvailable','agentToolsFilesRead','agentToolsFilesWrite','agentScreenshots','agentClipboard','agentOpenAppsLinks','confirmReadsOutsideProject']) {
      s[k] = typeof raw[k] === 'boolean' ? raw[k] : d[k];
    }
    s.maxAgentSteps = Math.round(clampNum(raw.maxAgentSteps, 1, 25, d.maxAgentSteps));
    s.agentAllowedFolders = Array.isArray(raw.agentAllowedFolders)
      ? raw.agentAllowedFolders.filter((x) => typeof x === 'string' && x.trim() && !x.includes('\0')).slice(0, 20).map((x) => x.slice(0, 1000))
      : [];
    s.activeProvider = typeof raw.activeProvider === 'string' && /^[a-z0-9_-]+$/i.test(raw.activeProvider) ? raw.activeProvider : 'ollama';
    s.providerConfigs = {};
    if (raw.providerConfigs && typeof raw.providerConfigs === 'object' && !Array.isArray(raw.providerConfigs)) {
      for (const [id, cfg] of Object.entries(raw.providerConfigs).slice(0, 40)) {
        if (!/^[a-z0-9_-]+$/i.test(id) || !cfg || typeof cfg !== 'object') continue;
        s.providerConfigs[id] = {
          apiKey: typeof cfg.apiKey === 'string' ? cfg.apiKey.slice(0, 500) : '',
          model: typeof cfg.model === 'string' ? cfg.model.slice(0, 200) : '',
          baseUrl: typeof cfg.baseUrl === 'string' && /^https?:\/\/[^\s]+$/.test(cfg.baseUrl.trim()) ? cfg.baseUrl.trim().replace(/\/+$/, '') : ''
        };
      }
    }
    return s;
  }
  function validateChats(raw) {
    if (!Array.isArray(raw)) return [];
    const chats = [];
    for (const c of raw.slice(0, 500)) {
      if (!c || typeof c !== 'object') continue;
      if (typeof c.id !== 'string' || !c.id) continue;
      const messages = [];
      if (Array.isArray(c.messages)) {
        for (const m of c.messages.slice(0, 2000)) {
          if (!m || typeof m !== 'object') continue;
          if (!['user', 'assistant'].includes(m.role)) continue;
          messages.push({
            role: m.role,
            content: typeof m.content === 'string' ? m.content.slice(0, 200000) : '',
            thinking: typeof m.thinking === 'string' ? m.thinking.slice(0, 200000) : '',
            images: Array.isArray(m.images) ? m.images.filter((x) => typeof x === 'string' && x.startsWith('data:image/')).slice(0, 8) : [],
            generatedImage: typeof m.generatedImage === 'string' && m.generatedImage.startsWith('data:image/') ? m.generatedImage : '',
            sources: Array.isArray(m.sources) ? m.sources.filter((x) => x && typeof x.url === 'string' && /^https?:\/\//.test(x.url)).slice(0, 10).map((x) => ({ title: String(x.title || x.url).slice(0, 200), url: x.url.slice(0, 1000) })) : [],
            model: typeof m.model === 'string' ? m.model.slice(0, 120) : '',
            fileContext: typeof m.fileContext === 'string' ? m.fileContext.slice(0, 300000) : '',
            fileNames: Array.isArray(m.fileNames) ? m.fileNames.filter((x) => typeof x === 'string').slice(0, 10).map((x) => x.slice(0, 200)) : [],
            stats: m.stats && typeof m.stats === 'object' ? { tokens: Number(m.stats.tokens) || 0, seconds: Number(m.stats.seconds) || 0 } : null,
            artifactIds: Array.isArray(m.artifactIds) ? m.artifactIds.filter((x) => typeof x === 'string').slice(0, 20) : [],
            toolActivity: Array.isArray(m.toolActivity) ? m.toolActivity.filter((x) => x && typeof x === 'object').slice(0, 30).map((x) => ({
              name: typeof x.name === 'string' ? x.name.slice(0, 60) : '',
              label: typeof x.label === 'string' ? x.label.slice(0, 120) : '',
              status: ['running', 'done', 'error', 'denied'].includes(x.status) ? x.status : 'done',
              detail: typeof x.detail === 'string' ? x.detail.slice(0, 300) : ''
            })) : [],
            ts: Number(m.ts) || 0
          });
        }
      }
      chats.push({
        id: c.id.slice(0, 80),
        projectId: typeof c.projectId === 'string' && c.projectId ? c.projectId.slice(0, 80) : '',
        artifacts: Array.isArray(c.artifacts) ? c.artifacts.slice(0, 100) : [],
        title: typeof c.title === 'string' && c.title.trim() ? c.title.slice(0, 120) : 'New chat',
        pinned: c.pinned === true,
        effort: ['fast','balanced','deep'].includes(c.effort) ? c.effort : '',
        skillIds: Array.isArray(c.skillIds)
          ? [...new Set(c.skillIds.filter((x) => typeof x === 'string' && /^[a-z0-9_-]+$/i.test(x)))].slice(0, 8) : [],
        createdAt: Number(c.createdAt) || Date.now(),
        updatedAt: Number(c.updatedAt) || Date.now(),
        messages
      });
    }
    return chats;
  }
  function chatToMarkdown(chat, assistantName) {
    const lines = ['# ' + (chat.title || 'MindLoom chat'), ''];
    for (const m of chat.messages || []) {
      lines.push('## ' + (m.role === 'user' ? 'You' : (assistantName || 'Free AI Assistant')));
      lines.push('');
      if (m.thinking) { lines.push('<details><summary>Thinking</summary>', '', m.thinking, '', '</details>', ''); }
      if (m.content) lines.push(m.content, '');
      if (m.toolActivity && m.toolActivity.length) {
        for (const t of m.toolActivity) lines.push('*(Agent: ' + t.label + (t.detail ? ' — ' + t.detail : '') + ')*', '');
      }
      if (m.generatedImage) lines.push('*(AI-generated image — saved from inside MindLoom)*', '');
      if (m.sources && m.sources.length) {
        lines.push('Sources:');
        for (const s of m.sources) lines.push('- [' + s.title + '](' + s.url + ')');
        lines.push('');
      }
    }
    const artifacts = Array.isArray(chat.artifacts) ? chat.artifacts : [];
    for (const a of artifacts) {
      if (!a || !Array.isArray(a.versions) || !a.versions.length) continue;
      const latest = a.versions[a.versions.length - 1];
      lines.push('## Artifact: ' + (a.title || 'Artifact') + ' (' + (a.type || 'code') + ', version ' + a.versions.length + ')', '');
      lines.push('```' + (a.type === 'html' ? 'html' : a.type === 'svg' ? 'svg' : a.type === 'markdown' ? 'markdown' : ''), latest.content || '', '```', '');
    }
    return lines.join('\n').trim() + '\n';
  }
  return { SYSTEM_PRESETS, DEFAULT_SETTINGS, ACCENTS, validateSettings, validateChats, chatToMarkdown };
});
