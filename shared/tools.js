(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Agent tools. Read-only tools run automatically; anything that opens, writes
  // or captures the screen needs the user's confirmation in the app first.
  // There is deliberately NO shell/terminal tool.
  const TOOLS = [
    {
      name: 'get_system_info', confirm: false, label: 'Checked system info',
      description: 'Get basic information about this computer: operating system, CPU, memory, date and time. Read-only.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'search_files', confirm: false, label: 'Searched files',
      description: 'Search for files by name inside the allowed folders (Documents, Downloads, Desktop and folders the user allowed in Settings). Returns matching paths. Read-only.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Part of the file name to look for' },
          folder: { type: 'string', description: 'Optional folder to search in (must be an allowed folder)' }
        },
        required: ['query']
      }
    },
    {
      name: 'list_folder', confirm: false, label: 'Listed a folder',
      description: 'List the files and folders inside an allowed folder. Read-only.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Folder path, e.g. Documents or an absolute path inside an allowed folder' } },
        required: ['path']
      }
    },
    {
      name: 'read_text_file', confirm: false, label: 'Read a file',
      description: 'Read a text file inside an allowed folder. Read-only, size-limited.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Path to the text file' } },
        required: ['path']
      }
    },
    {
      name: 'open_url', confirm: true, label: 'Opened a web page',
      description: 'Open a web page (http/https) in the user\'s browser. The user confirms first.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Full http:// or https:// URL' } },
        required: ['url']
      }
    },
    {
      name: 'open_file_or_folder', confirm: true, label: 'Opened a file/folder',
      description: 'Open a file or folder (inside an allowed folder) with its normal app. The user confirms first.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Path to the file or folder' } },
        required: ['path']
      }
    },
    {
      name: 'open_app', confirm: true, label: 'Opened an app',
      description: 'Launch an installed app by name, e.g. "notepad", "Calculator", "Firefox". The user confirms first.',
      parameters: {
        type: 'object',
        properties: { app: { type: 'string', description: 'App name only, no paths or commands' } },
        required: ['app']
      }
    },
    {
      name: 'write_text_file', confirm: true, label: 'Wrote a file',
      description: 'Create a text file in an allowed folder. The user confirms first, and overwriting an existing file needs a second explicit confirmation.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, e.g. Documents/notes.txt' },
          content: { type: 'string', description: 'Full text content to write' }
        },
        required: ['path', 'content']
      }
    },
    {
      name: 'search_code', confirm: false, label: 'Searched code',
      description: 'Search for text across files in the project folder (skips node_modules, .git, dist). Returns file:line matches. Read-only.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Exact text to search for' },
          folder: { type: 'string', description: 'Optional subfolder of the project to limit the search' }
        },
        required: ['query']
      }
    },
    {
      name: 'edit_file', confirm: true, label: 'Edited a file',
      description: 'Edit a text file in the project/allowed folders. Either replace exact oldText with newText (oldText must appear exactly once), or provide content to rewrite the whole file. The user sees a diff and confirms first.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path inside the project or an allowed folder' },
          oldText: { type: 'string', description: 'Exact text to replace (must appear exactly once)' },
          newText: { type: 'string', description: 'Replacement text' },
          content: { type: 'string', description: 'Whole new file content (instead of oldText/newText)' }
        },
        required: ['path']
      }
    },
    {
      name: 'create_file', confirm: true, label: 'Created a file',
      description: 'Create a new text file in the project/allowed folders. Fails if the file already exists (use edit_file then). The user confirms first.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'New file path' },
          content: { type: 'string', description: 'File content' }
        },
        required: ['path', 'content']
      }
    },
    {
      name: 'create_folder', confirm: true, label: 'Created a folder',
      description: 'Create a folder inside the project/allowed folders. The user confirms first.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Folder path to create' } },
        required: ['path']
      }
    },
    {
      name: 'run_command', confirm: true, label: 'Ran a command',
      description: 'Run one command inside the project folder (for example tests or a build) and get its output. The user sees the exact command and confirms every single run. No interactive input.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string', description: 'The exact command to run in the project folder' } },
        required: ['command']
      }
    },
    {
      name: 'git_status', confirm: false, label: 'Checked git status',
      description: 'Show git status of the project folder (changed files, branch). Read-only; honest error if it is not a git repo.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'git_diff', confirm: false, label: 'Checked git diff',
      description: 'Show the git diff of uncommitted changes in the project folder (capped). Read-only.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Optional file to limit the diff to' } }
      }
    },
    {
      name: 'copy_to_clipboard', confirm: false, label: 'Copied to clipboard',
      description: 'Copy text to the user\'s clipboard so they can paste it.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'Text to copy' } },
        required: ['text']
      }
    },
    {
      name: 'browser_open', confirm: false, label: 'Opened page in browser',
      description: 'Open an http/https page in the built-in MindLoom browser panel so you and the user can see it.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Full http:// or https:// URL' } },
        required: ['url']
      }
    },
    {
      name: 'browser_read', confirm: false, label: 'Read the web page',
      description: 'Read the current browser page: title, URL, readable text, links and form fields (capped). Use before clicking or typing.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'browser_click', confirm: false, label: 'Clicked in browser',
      description: 'Click a link or button on the current page, by its visible text or by link index from browser_read. Clicks that submit a form, buy, pay or sign in ask the user to confirm first.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Visible text of the link/button' },
          index: { type: 'number', description: 'Link index from browser_read' }
        }
      }
    },
    {
      name: 'browser_type', confirm: false, label: 'Typed in browser',
      description: 'Type text into a field on the current page, found by label or placeholder. NEVER password, code or payment fields — those are refused; the user logs in manually. Set submit=true only if the form should be submitted (user confirms).',
      parameters: {
        type: 'object',
        properties: {
          field: { type: 'string', description: 'Field label, placeholder or name' },
          text: { type: 'string', description: 'Text to type' },
          submit: { type: 'boolean', description: 'Submit the form after typing (user confirms first)' }
        },
        required: ['field', 'text']
      }
    },
    {
      name: 'browser_scroll', confirm: false, label: 'Scrolled the page',
      description: 'Scroll the current browser page up or down.',
      parameters: {
        type: 'object',
        properties: { direction: { type: 'string', description: '"down" or "up"' } }
      }
    },
    {
      name: 'browser_screenshot', confirm: false, label: 'Screenshot of page',
      description: 'Capture the current browser page as an image so you can see its layout.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'browser_back', confirm: false, label: 'Browser back',
      description: 'Go back one page in the built-in browser.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'browser_forward', confirm: false, label: 'Browser forward',
      description: 'Go forward one page in the built-in browser.',
      parameters: { type: 'object', properties: {} }
    },
    {
      name: 'take_screenshot', confirm: true, label: 'Took a screenshot',
      description: 'Capture the user\'s screen so you can see it. The user confirms first (unless they turned that off in Settings).',
      parameters: { type: 'object', properties: {} }
    }
  ];
  const TOOL_BY_NAME = {};
  for (const t of TOOLS) TOOL_BY_NAME[t.name] = t;

  // OpenAI/Ollama function-calling definitions.
  function toolDefinitions(opts) {
    const exclude = new Set((opts && opts.exclude) || []);
    return TOOLS.filter((t) => !exclude.has(t.name)).map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters }
    }));
  }
  function needsConfirm(name) {
    const t = TOOL_BY_NAME[name];
    return !t || t.confirm === true;
  }
  function toolLabel(name) {
    const t = TOOL_BY_NAME[name];
    return t ? t.label : 'Used a tool';
  }
  const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv|log|js|ts|py|html|css|xml|yml|yaml|ini|toml|sh|bat|c|cpp|h|java|rs|go|rb|php|text)$/i;
  // Validate + normalize tool arguments. Returns {ok, args} or {ok:false, error}.
  function validateToolArgs(name, rawArgs) {
    const tool = TOOL_BY_NAME[name];
    if (!tool) return { ok: false, error: 'Unknown tool "' + String(name || '') + '".' };
    let args = rawArgs;
    if (typeof args === 'string') {
      try { args = JSON.parse(args || '{}'); } catch { return { ok: false, error: 'Tool arguments were not valid JSON.' }; }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    const str = (v, max) => (typeof v === 'string' ? v.slice(0, max || 2000).trim() : '');
    const out = {};
    for (const key of Object.keys(tool.parameters.properties || {})) {
      if (args[key] !== undefined) out[key] = args[key];
    }
    const required = tool.parameters.required || [];
    for (const key of required) {
      if (out[key] === undefined || out[key] === null || (typeof out[key] === 'string' && !out[key].trim())) {
        return { ok: false, error: 'Tool ' + name + ' is missing its "' + key + '" argument.' };
      }
    }
    if (name === 'search_files') {
      out.query = str(out.query, 200);
      if (!out.query) return { ok: false, error: 'search_files needs a search word.' };
      if (out.folder !== undefined) out.folder = str(out.folder, 1000);
    }
    if (name === 'list_folder' || name === 'read_text_file' || name === 'open_file_or_folder') {
      out.path = str(out.path, 1000);
      if (!out.path || out.path.includes('\0')) return { ok: false, error: name + ' needs a valid path.' };
    }
    if (name === 'write_text_file') {
      out.path = str(out.path, 1000);
      out.content = typeof out.content === 'string' ? out.content.slice(0, 200000) : '';
      if (!out.path || out.path.includes('\0')) return { ok: false, error: 'write_text_file needs a valid path.' };
      if (!TEXT_EXT_RE.test(out.path)) {
        return { ok: false, error: 'For safety, MindLoom only writes text files (.txt, .md, .json, code files and similar) — not "' + out.path + '".' };
      }
    }
    if (name === 'open_url') {
      out.url = str(out.url, 2000);
      if (!/^https?:\/\/[^\s]+$/i.test(out.url)) return { ok: false, error: 'open_url only opens http:// or https:// pages.' };
    }
    if (name === 'open_app') {
      out.app = str(out.app, 80);
      // App name only: no paths, no shell metacharacters, no flags.
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(out.app) || out.app.includes('..')) {
        return { ok: false, error: 'open_app takes a plain app name only (no paths or commands).' };
      }
    }
    if (name === 'search_code') {
      out.query = str(out.query, 300);
      if (!out.query) return { ok: false, error: 'search_code needs text to search for.' };
      if (out.folder !== undefined) out.folder = str(out.folder, 1000);
    }
    if (name === 'edit_file') {
      out.path = str(out.path, 1000);
      if (!out.path || out.path.includes('\0')) return { ok: false, error: 'edit_file needs a valid path.' };
      if (!TEXT_EXT_RE.test(out.path)) return { ok: false, error: 'For safety, MindLoom only edits text/code files — not "' + out.path + '".' };
      const hasReplace = typeof out.oldText === 'string' && out.oldText.length > 0;
      const hasContent = typeof out.content === 'string';
      if (!hasReplace && !hasContent) return { ok: false, error: 'edit_file needs oldText+newText, or content for a whole-file rewrite.' };
      if (hasReplace) {
        out.oldText = out.oldText.slice(0, 100000);
        out.newText = typeof out.newText === 'string' ? out.newText.slice(0, 100000) : '';
        delete out.content;
      } else {
        out.content = out.content.slice(0, 200000);
        delete out.oldText; delete out.newText;
      }
    }
    if (name === 'create_file') {
      out.path = str(out.path, 1000);
      out.content = typeof out.content === 'string' ? out.content.slice(0, 200000) : '';
      if (!out.path || out.path.includes('\0')) return { ok: false, error: 'create_file needs a valid path.' };
      if (!TEXT_EXT_RE.test(out.path)) return { ok: false, error: 'For safety, MindLoom only creates text/code files — not "' + out.path + '".' };
    }
    if (name === 'create_folder') {
      out.path = str(out.path, 1000);
      if (!out.path || out.path.includes('\0')) return { ok: false, error: 'create_folder needs a valid path.' };
    }
    if (name === 'run_command') {
      out.command = typeof out.command === 'string' ? out.command.trim().slice(0, 1000) : '';
      if (!out.command) return { ok: false, error: 'run_command needs a command to run.' };
      if (/[\r\n\0]/.test(out.command)) return { ok: false, error: 'run_command runs one single-line command at a time.' };
    }
    if (name === 'git_diff' && out.path !== undefined) out.path = str(out.path, 1000);
    if (name === 'browser_open') {
      out.url = str(out.url, 2000);
      if (!/^https?:\/\/[^\s]+$/i.test(out.url)) {
        return { ok: false, error: 'Blocked: the agent browser only opens http:// and https:// pages — not file://, javascript:, data: or other schemes.' };
      }
    }
    if (name === 'browser_click') {
      if (out.text !== undefined) out.text = str(out.text, 200);
      if (out.index !== undefined) out.index = Math.max(0, Math.round(Number(out.index) || 0));
      if (!out.text && out.index === undefined) return { ok: false, error: 'browser_click needs the visible text or a link index from browser_read.' };
    }
    if (name === 'browser_type') {
      out.field = str(out.field, 200);
      out.text = typeof out.text === 'string' ? out.text.slice(0, 4000) : '';
      out.submit = out.submit === true;
      if (!out.field) return { ok: false, error: 'browser_type needs the field label or placeholder.' };
      if (/password|otp|one-time|cvv|card number|verification code/i.test(out.field)) {
        return { ok: false, error: 'Refused: the AI never types passwords, codes or payment details. Ask the user to enter that themselves in the browser panel.' };
      }
    }
    if (name === 'browser_scroll') {
      out.direction = out.direction === 'up' ? 'up' : 'down';
    }
    if (name === 'copy_to_clipboard') {
      out.text = typeof out.text === 'string' ? out.text.slice(0, 100000) : '';
      if (!out.text) return { ok: false, error: 'copy_to_clipboard needs text to copy.' };
    }
    return { ok: true, args: out };
  }
  // Human description for the confirmation modal: exactly what will happen.
  function describeTool(name, args) {
    const a = args || {};
    switch (name) {
      case 'open_url': return 'Open this web page in your browser:\n' + a.url;
      case 'open_file_or_folder': return 'Open this with its normal app:\n' + a.path;
      case 'open_app': return 'Launch this app:\n' + a.app;
      case 'write_text_file': {
        const preview = String(a.content || '').slice(0, 600);
        return 'Write this text file:\n' + a.path + '\n\n--- Preview ---\n' + preview +
          (String(a.content || '').length > 600 ? '\n… (preview cut short)' : '');
      }
      case 'take_screenshot': return 'Take a screenshot of your screen and show it to the AI in this chat.';
      case 'edit_file': return 'Edit this file (diff shown below):\n' + a.path;
      case 'create_file': return 'Create this new file:\n' + a.path + '\n\n--- Preview ---\n' + String(a.content || '').slice(0, 600);
      case 'create_folder': return 'Create this folder:\n' + a.path;
      case 'run_command': return 'Run this exact command in your project folder:\n\n' + a.command + '\n\nMindLoom asks every time — there is no always-allow for commands.';
      default: return toolLabel(name);
    }
  }
  // Pure path containment check (string logic; caller resolves symlinks too).
  function normalizePath(p) {
    let s = String(p || '').replace(/\\/g, '/');
    const isAbs = s.startsWith('/') || /^[A-Za-z]:\//.test(s);
    const drive = /^[A-Za-z]:/.test(s) ? s.slice(0, 2) : '';
    const parts = [];
    for (const part of s.replace(/^[A-Za-z]:/, '').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { parts.pop(); continue; }
      parts.push(part);
    }
    return (drive ? drive + '/' : isAbs ? '/' : '') + parts.join('/');
  }
  function isPathAllowed(target, roots) {
    const t = normalizePath(target);
    if (!t || !(t.startsWith('/') || /^[A-Za-z]:\//.test(t))) return false;
    const tl = t.toLowerCase();
    return (roots || []).some((root) => {
      const r = normalizePath(root).replace(/\/+$/, '');
      if (!r) return false;
      const rl = r.toLowerCase();
      return tl === rl || tl.startsWith(rl + '/');
    });
  }
  // Normalize Ollama message.tool_calls into [{id, name, args}].
  function parseOllamaToolCalls(message) {
    const calls = message && Array.isArray(message.tool_calls) ? message.tool_calls : [];
    return calls.map((c, i) => {
      const fn = (c && c.function) || {};
      return {
        id: (c && c.id) || 'call_' + i,
        name: fn.name || '',
        args: fn.arguments !== undefined ? fn.arguments : {}
      };
    }).filter((c) => c.name);
  }
  // Accumulate OpenAI SSE delta.tool_calls fragments into complete calls.
  function mergeToolCallDeltas(acc, deltas) {
    const list = Array.isArray(acc) ? acc : [];
    for (const d of deltas || []) {
      const idx = Number.isInteger(d.index) ? d.index : list.length;
      while (list.length <= idx) list.push({ id: '', name: '', argsText: '' });
      const slot = list[idx];
      if (d.id) slot.id = d.id;
      const fn = d.function || {};
      if (fn.name) slot.name += fn.name;
      if (typeof fn.arguments === 'string') slot.argsText += fn.arguments;
    }
    return list;
  }
  function finalizeToolCalls(acc) {
    return (acc || []).filter((c) => c.name).map((c, i) => {
      let args = {};
      try { args = JSON.parse(c.argsText || '{}'); } catch { args = c.argsText; }
      return { id: c.id || 'call_' + i, name: c.name, args };
    });
  }
  // Small readable line diff for the edit confirmation modal (LCS, capped).
  function makeDiff(oldText, newText, maxLines) {
    const a = String(oldText || '').split('\n');
    const b = String(newText || '').split('\n');
    const cap = maxLines || 120;
    if (a.length > 800 || b.length > 800) {
      return '(file is large — showing sizes only)\n- ' + a.length + ' lines before\n+ ' + b.length + ' lines after';
    }
    const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0; let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { out.push('  ' + a[i]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push('- ' + a[i]); i++; }
      else { out.push('+ ' + b[j]); j++; }
    }
    while (i < a.length) out.push('- ' + a[i++]);
    while (j < b.length) out.push('+ ' + b[j++]);
    // Trim long unchanged runs for readability.
    const trimmed = [];
    let run = [];
    const flush = () => {
      if (run.length > 7) {
        trimmed.push(run[0], run[1], run[2], '  … (' + (run.length - 6) + ' unchanged lines) …', run[run.length - 3], run[run.length - 2], run[run.length - 1]);
      } else trimmed.push(...run);
      run = [];
    };
    for (const line of out) {
      if (line.startsWith('  ')) run.push(line);
      else { flush(); trimmed.push(line); }
    }
    flush();
    if (trimmed.length > cap) return trimmed.slice(0, cap).join('\n') + '\n… (diff cut short)';
    return trimmed.join('\n');
  }
  const TOOL_CATEGORIES = {
    search_files: 'filesRead', list_folder: 'filesRead', read_text_file: 'filesRead',
    search_code: 'filesRead', git_status: 'filesRead', git_diff: 'filesRead',
    write_text_file: 'filesWrite', edit_file: 'filesWrite', create_file: 'filesWrite', create_folder: 'filesWrite',
    run_command: 'commands',
    open_url: 'openAppsLinks', open_file_or_folder: 'openAppsLinks', open_app: 'openAppsLinks',
    copy_to_clipboard: 'clipboard',
    take_screenshot: 'screenshots',
    browser_open: 'browser', browser_read: 'browser', browser_click: 'browser', browser_type: 'browser',
    browser_scroll: 'browser', browser_back: 'browser', browser_forward: 'browser',
    browser_screenshot: 'browser'
  };
  // Which built-in tools the Settings toggles switch off. Confirmation safety
  // for writes/commands is NOT a toggle and cannot be removed here.
  function excludedToolNames(settings) {
    const s = settings || {};
    const off = new Set();
    const gate = (on, cat) => { if (on === false) for (const [n, c] of Object.entries(TOOL_CATEGORIES)) if (c === cat) off.add(n); };
    gate(s.agentToolsFilesRead, 'filesRead');
    gate(s.agentToolsFilesWrite, 'filesWrite');
    gate(s.allowCommands, 'commands');
    gate(s.agentBrowserEnabled, 'browser');
    gate(s.agentClipboard, 'clipboard');
    gate(s.agentOpenAppsLinks, 'openAppsLinks');
    if (s.agentScreenshots === false) { off.add('take_screenshot'); off.add('browser_screenshot'); }
    return [...off];
  }
  function toolDefinitionsForSettings(settings, extraDefs) {
    const s = settings || {};
    if (s.agentModeAvailable === false) return [];
    return toolDefinitions({ exclude: excludedToolNames(s) }).concat(extraDefs || []);
  }
  return {
    TOOLS, TOOL_BY_NAME, TOOL_CATEGORIES, excludedToolNames, toolDefinitionsForSettings, toolDefinitions, needsConfirm, toolLabel, makeDiff,
    validateToolArgs, describeTool, normalizePath, isPathAllowed,
    parseOllamaToolCalls, mergeToolCallDeltas, finalizeToolCalls
  };
});
