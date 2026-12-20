(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Connectors give the AI extra tools. Built-ins need no account; token
  // connectors use the user's own token (stored only on this computer);
  // custom MCP servers are user-added. Google Drive/Gmail/Calendar need OAuth
  // app credentials MindLoom does not have — they are only available through a
  // custom MCP server the user sets up, never a fake Connect button.
  const BUILTIN_CONNECTORS = [
    { id: 'filesystem', name: 'Filesystem', icon: 'file', setting: 'agentToolsFilesRead', blurb: 'Read and search files in your allowed folders (Documents, Downloads, Desktop, project folder). Writes have their own toggle in Agent settings.' },
    { id: 'browser', name: 'Web Browser', icon: 'globe', setting: 'agentBrowserEnabled', blurb: 'The built-in browser panel. In Agent mode the AI can open, read, click and type (never passwords or payment details).' },
    { id: 'websearch', name: 'Web Search', icon: 'search', setting: 'webSearchDefault', blurb: 'Free web search with sources, no API key. This toggle is the default for new chats; the composer toggle still controls each message.' },
    { id: 'memory', name: 'Memory', icon: 'brain', setting: 'memoryEnabled', blurb: 'Things you asked MindLoom to remember, saved only on this computer and shared with the AI in every chat.' },
    { id: 'screenshot', name: 'Screenshot', icon: 'camera', setting: 'agentScreenshots', blurb: 'Let the AI see your screen when you ask (confirmation first, unless you turn that off).' }
  ];
  const TOKEN_CONNECTORS = [
    {
      id: 'github', name: 'GitHub', icon: 'code', readOnly: true, category: 'developer',
      purpose: 'List your repos, read files, issues and pull requests. Read-only.',
      permissions: ['Read your repositories, files, issues and pull requests (MindLoom never writes to GitHub)'],
      blurb: 'Read-only: list your repos, read repo files, list issues and pull requests, search code. MindLoom never writes to GitHub.',
      tokenLabel: 'Personal access token',
      tokenUrl: 'https://github.com/settings/tokens',
      defaultBaseUrl: 'https://api.github.com',
      tools: [
        { name: 'github_list_repos', description: 'List the GitHub repositories of the token owner (name, description, language, updated). Read-only.', parameters: { type: 'object', properties: {} } },
        { name: 'github_read_file', description: 'Read a file from a GitHub repo. Read-only.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo' }, path: { type: 'string', description: 'File path in the repo' } }, required: ['repo', 'path'] } },
        { name: 'github_list_issues', description: 'List open issues in a GitHub repo. Read-only.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo' } }, required: ['repo'] } },
        { name: 'github_list_prs', description: 'List open pull requests in a GitHub repo. Read-only.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo' } }, required: ['repo'] } },
        { name: 'github_search_code', description: 'Search code inside a GitHub repo. Read-only.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo' }, query: { type: 'string', description: 'Text to search for' } }, required: ['repo', 'query'] } }
      ]
    },
    {
      id: 'notion', name: 'Notion', icon: 'file', readOnly: true, category: 'productivity',
      purpose: 'Search and read pages shared with your Notion integration. Read-only.',
      permissions: ['Search and read pages you share with the integration (MindLoom never edits Notion)'],
      blurb: 'Read-only: search pages shared with your Notion integration and read page text. MindLoom never edits Notion.',
      tokenLabel: 'Internal integration token',
      tokenUrl: 'https://www.notion.so/my-integrations',
      defaultBaseUrl: 'https://api.notion.com/v1',
      tools: [
        { name: 'notion_search', description: 'Search Notion pages shared with the integration. Read-only.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search words' } }, required: ['query'] } },
        { name: 'notion_read_page', description: 'Read the text blocks of a Notion page by id. Read-only.', parameters: { type: 'object', properties: { pageId: { type: 'string', description: 'Notion page id from notion_search' } }, required: ['pageId'] } }
      ]
    },
    {
      id: 'slack', name: 'Slack', icon: 'spark', readOnly: false, category: 'chat',
      purpose: 'Read channels and messages; send only with your confirmation.',
      permissions: ['List channels and read recent messages', 'Send messages — MindLoom asks you to confirm first, every time'],
      blurb: 'List channels and read recent messages. Sending a message is possible only with your confirmation in MindLoom, every time.',
      tokenLabel: 'Bot or user token (xoxb-/xoxp-)',
      tokenUrl: 'https://api.slack.com/apps',
      defaultBaseUrl: 'https://slack.com/api',
      tools: [
        { name: 'slack_list_channels', description: 'List Slack channels the token can see.', parameters: { type: 'object', properties: {} } },
        { name: 'slack_read_messages', description: 'Read recent messages in a Slack channel by channel id.', parameters: { type: 'object', properties: { channel: { type: 'string', description: 'Channel id from slack_list_channels' } }, required: ['channel'] } },
        { name: 'slack_send_message', description: 'Send a message to a Slack channel. The user confirms the exact message first, every time.', parameters: { type: 'object', properties: { channel: { type: 'string', description: 'Channel id' }, text: { type: 'string', description: 'Message text' } }, required: ['channel', 'text'] } }
      ]
    },
    {
      id: 'discord', name: 'Discord', icon: 'game', readOnly: false, category: 'chat',
      purpose: 'Read channels in servers your bot is in; send only with your confirmation.',
      blurb: 'Use a Discord bot token. The bot must be invited to your server with Read Messages / Send Messages permission. Sending asks you to confirm the exact message every time.',
      tokenLabel: 'Bot token',
      tokenUrl: 'https://discord.com/developers/applications',
      defaultBaseUrl: 'https://discord.com/api/v10',
      permissions: ['See servers and channels the bot is in', 'Read recent messages in those channels', 'Send messages as the bot — MindLoom asks you to confirm first, every time'],
      tools: [
        { name: 'discord_list_servers', description: 'List Discord servers (guilds) the bot is in.', parameters: { type: 'object', properties: {} } },
        { name: 'discord_list_channels', description: 'List text channels in a Discord server by server id.', parameters: { type: 'object', properties: { guildId: { type: 'string', description: 'Server id from discord_list_servers' } }, required: ['guildId'] } },
        { name: 'discord_read_messages', description: 'Read recent messages in a Discord channel by channel id.', parameters: { type: 'object', properties: { channelId: { type: 'string', description: 'Channel id from discord_list_channels' } }, required: ['channelId'] } },
        { name: 'discord_send_message', description: 'Send a message to a Discord channel as the bot. The user confirms the exact message first, every time.', parameters: { type: 'object', properties: { channelId: { type: 'string', description: 'Channel id' }, text: { type: 'string', description: 'Message text' } }, required: ['channelId', 'text'] } }
      ]
    }
  ];
  function tokenConnectorById(id) { return TOKEN_CONNECTORS.find((c) => c.id === id) || null; }
  function connectorToolDefinitions(store) {
    const defs = [];
    for (const conn of TOKEN_CONNECTORS) {
      const cfg = store && store[conn.id];
      if (!cfg || !cfg.enabled || !cfg.token) continue;
      for (const t of conn.tools) {
        defs.push({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } });
      }
    }
    return defs;
  }
  function isConnectorTool(name) {
    return TOKEN_CONNECTORS.some((c) => c.tools.some((t) => t.name === name));
  }
  function connectorForTool(name) {
    return TOKEN_CONNECTORS.find((c) => c.tools.some((t) => t.name === name)) || null;
  }
  function validateConnectorStore(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const conn of TOKEN_CONNECTORS) {
      const cfg = raw[conn.id];
      if (!cfg || typeof cfg !== 'object') continue;
      out[conn.id] = {
        enabled: cfg.enabled === true,
        token: typeof cfg.token === 'string' ? cfg.token.slice(0, 1000) : '',
        baseUrl: typeof cfg.baseUrl === 'string' && /^https?:\/\/[^\s]+$/.test(cfg.baseUrl.trim())
          ? cfg.baseUrl.trim().replace(/\/+$/, '') : '',
        account: typeof cfg.account === 'string' ? cfg.account.slice(0, 200) : ''
      };
    }
    return out;
  }
  function validateMcpServers(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const s of raw.slice(0, 20)) {
      if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) continue;
      const type = s.type === 'http' ? 'http' : 'stdio';
      const env = {};
      if (s.env && typeof s.env === 'object' && !Array.isArray(s.env)) {
        for (const [k, v] of Object.entries(s.env).slice(0, 30)) {
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string') env[k] = v.slice(0, 2000);
        }
      }
      out.push({
        id: s.id.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'server',
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 80) : 'MCP server',
        type,
        command: typeof s.command === 'string' ? s.command.slice(0, 500) : '',
        args: Array.isArray(s.args) ? s.args.filter((a) => typeof a === 'string').slice(0, 30).map((a) => a.slice(0, 1000)) : [],
        env,
        url: typeof s.url === 'string' && /^https?:\/\/[^\s]+$/.test(s.url.trim()) ? s.url.trim().slice(0, 1000) : '',
        authToken: typeof s.authToken === 'string' ? s.authToken.slice(0, 1000) : '',
        enabled: s.enabled === true,
        confirmEvery: s.confirmEvery !== false,
        preset: typeof s.preset === 'string' ? s.preset.slice(0, 40) : ''
      });
    }
    return out;
  }
  const MUTATING_RE = /(create|update|delete|remove|write|edit|send|post|publish|upload|move|rename|execute|run|set_|add_|insert|modify|patch|put_|destroy|drop|clear|pay|buy|order)/i;
  function mcpToolNeedsConfirm(server, toolName) {
    if (!server) return true;
    if (server.confirmEvery !== false) return true;
    return MUTATING_RE.test(String(toolName || ''));
  }
  function mcpToolName(serverId, toolName) {
    return 'mcp__' + String(serverId).replace(/[^a-z0-9_-]/gi, '_') + '__' + String(toolName).replace(/[^a-z0-9_-]/gi, '_');
  }
  function parseMcpToolName(namespaced) {
    const m = String(namespaced || '').match(/^mcp__([^_][^]*?)__(.+)$/);
    if (!m) return null;
    return { serverId: m[1], toolName: m[2] };
  }
  // One-click MCP presets. Only commands that are officially documented are
  // hardcoded; anything else stays a custom server the user configures.
  const ROBLOX_PRESET = {
    id: 'roblox-studio', name: 'Roblox Studio',
    blurb: 'Let the AI work in Roblox Studio through its built-in MCP server: read and edit scripts, explore the game tree, run Luau, playtest and more (exact tools come from Studio).',
    steps: [
      'Open Roblox Studio and open your place.',
      'Open the Assistant panel, click the \u2026 menu, choose Manage MCP Servers.',
      'Turn on "Enable Studio as MCP server".',
      'Keep Studio open, then press Connect here and Test connection.'
    ]
  };
  function expandWindowsEnv(value, env) {
    return String(value || '').replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, name) => {
      const v = env && (env[name] || env[name.toUpperCase()]);
      return typeof v === 'string' && v ? v : m;
    });
  }
  // Returns {available, command, args, display} or {available:false, reason}.
  function robloxPresetCommand(platform, env) {
    if (platform === 'win32') {
      const bat = expandWindowsEnv('%LOCALAPPDATA%\\Roblox\\mcp.bat', env || {});
      return { available: true, command: 'cmd.exe', args: ['/c', bat], display: 'cmd.exe /c ' + bat };
    }
    if (platform === 'darwin') {
      const cmd = '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP';
      return { available: true, command: cmd, args: [], display: cmd };
    }
    return { available: false, reason: 'Roblox Studio does not run on Linux, so this connector is unavailable here. On Windows or Mac, enable Studio as an MCP server (Assistant > \u2026 > Manage MCP Servers) and connect from MindLoom there.' };
  }
  function filesystemPresetCommand(folder) {
    const f = String(folder || '').trim();
    if (!f) return { available: false, reason: 'Pick a folder first.' };
    return { available: true, command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', f],
      display: 'npx -y @modelcontextprotocol/server-filesystem ' + f,
      note: 'Uses the official MCP filesystem server; npx downloads it on first run (internet needed once, Node.js required).' };
  }

  // ---- Connectors centre registry ----
  const CONNECTOR_CATEGORIES = [
    { id: 'builtin', label: 'Built-in' },
    { id: 'google', label: 'Google' },
    { id: 'productivity', label: 'Productivity' },
    { id: 'developer', label: 'Developer' },
    { id: 'chat', label: 'Chat' },
    { id: 'games', label: 'Games' },
    { id: 'custom', label: 'Custom MCP' }
  ];
  function firstSentence(text) {
    const t = String(text || '').trim();
    const m = t.match(/^[^.!?]+[.!?]/);
    return m ? m[0] : t.slice(0, 120);
  }
  // Build centre cards from current state. googleServices comes from
  // shared/google.js so this module stays dependency-free.
  function connectorRegistry(state) {
    const st = state || {};
    const settings = st.settings || {};
    const store = st.connectorStore || {};
    const googleStore = st.googleStore || {};
    const mcpServers = Array.isArray(st.mcpServers) ? st.mcpServers : [];
    const entries = [];
    for (const conn of BUILTIN_CONNECTORS) {
      const on = settings[conn.setting] !== false && !!settings[conn.setting];
      entries.push({
        id: 'builtin-' + conn.id, refId: conn.id, kind: 'builtin', category: 'builtin',
        name: conn.name, icon: conn.icon, purpose: firstSentence(conn.blurb),
        status: on ? 'on' : 'off', statusLabel: on ? 'Built-in · On' : 'Built-in · Off',
        enabled: on, account: '', tools: [], readOnly: false
      });
    }
    for (const svc of st.googleServices || []) {
      const cfg = googleStore[svc.id] || {};
      const connected = !!(cfg.refreshToken && cfg.clientId);
      entries.push({
        id: 'google-' + svc.id, refId: svc.id, kind: 'google', category: 'google',
        name: svc.name, icon: svc.icon, purpose: svc.purpose,
        status: connected ? 'connected' : 'not-connected',
        statusLabel: connected ? 'Connected' : 'Not connected',
        enabled: connected && cfg.enabled !== false, account: cfg.account || '',
        tools: svc.tools.map((t) => t.name), readOnly: svc.id === 'drive'
      });
    }
    for (const conn of TOKEN_CONNECTORS) {
      const cfg = store[conn.id] || {};
      const connected = !!cfg.token;
      entries.push({
        id: 'token-' + conn.id, refId: conn.id, kind: 'token', category: conn.category || 'productivity',
        name: conn.name, icon: conn.icon, purpose: conn.purpose || firstSentence(conn.blurb),
        status: connected ? 'connected' : 'not-connected',
        statusLabel: connected ? 'Connected' : 'Not connected',
        enabled: connected && !!cfg.enabled, account: cfg.account || '',
        tools: conn.tools.map((t) => t.name), readOnly: !!conn.readOnly
      });
    }
    const roblox = mcpServers.find((s) => s.preset === 'roblox-studio');
    entries.push({
      id: 'preset-roblox-studio', refId: 'roblox-studio', kind: 'mcp-preset', category: 'games',
      name: 'Roblox Studio', icon: 'game',
      purpose: 'Work in Roblox Studio through its built-in MCP server.',
      status: roblox ? 'connected' : 'not-connected',
      statusLabel: roblox ? 'Added' : 'Not connected',
      enabled: !!(roblox && roblox.enabled), account: '', tools: [], readOnly: false
    });
    const fsMcp = mcpServers.find((s) => s.preset === 'mcp-filesystem');
    entries.push({
      id: 'preset-mcp-filesystem', refId: 'mcp-filesystem', kind: 'mcp-preset', category: 'developer',
      name: 'Filesystem (MCP)', icon: 'folder',
      purpose: 'Official MCP filesystem server for one folder you pick.',
      status: fsMcp ? 'connected' : 'not-connected',
      statusLabel: fsMcp ? 'Added' : 'Not connected',
      enabled: !!(fsMcp && fsMcp.enabled), account: '', tools: [], readOnly: false
    });
    for (const server of mcpServers.filter((s) => !s.preset)) {
      entries.push({
        id: 'mcp-' + server.id, refId: server.id, kind: 'custom-mcp', category: 'custom',
        name: server.name, icon: 'plug',
        purpose: server.type === 'http' ? server.url : [server.command, ...(server.args || [])].join(' '),
        status: 'connected', statusLabel: server.enabled ? 'Added · On' : 'Added · Off',
        enabled: !!server.enabled, account: '', tools: [], readOnly: false
      });
    }
    entries.push({
      id: 'add-custom-mcp', refId: '', kind: 'add-custom', category: 'custom',
      name: 'Add custom MCP server', icon: 'plus',
      purpose: 'Connect any Model Context Protocol server (stdio command or HTTP URL).',
      status: 'not-connected', statusLabel: 'Custom', enabled: false, account: '', tools: [], readOnly: false
    });
    return entries;
  }
  function filterConnectors(entries, query, category) {
    const q = String(query || '').trim().toLowerCase();
    return (entries || []).filter((e) => {
      if (category && category !== 'all' && e.category !== category) return false;
      if (!q) return true;
      return (e.name + ' ' + e.purpose + ' ' + e.category).toLowerCase().includes(q);
    });
  }
  return {
    BUILTIN_CONNECTORS, CONNECTOR_CATEGORIES, connectorRegistry, filterConnectors, ROBLOX_PRESET, expandWindowsEnv, robloxPresetCommand, filesystemPresetCommand, TOKEN_CONNECTORS, tokenConnectorById, connectorToolDefinitions,
    isConnectorTool, connectorForTool, validateConnectorStore, validateMcpServers,
    mcpToolNeedsConfirm, mcpToolName, parseMcpToolName
  };
});
